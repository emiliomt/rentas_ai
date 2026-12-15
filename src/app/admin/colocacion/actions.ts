"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { esEtapaPrevia, TIPOS_DOCUMENTO } from "@/domain/colocacion";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { aplicanteDatosSchema, aplicanteNuevoSchema, conversionSchema, decisionSchema } from "@/lib/validation/colocacion";

const BUCKET = "inquilinos"; // carpeta aplicantes/{applicant_id}/… (solo administradores; ver migración 17)
const idValido = (id: string) => z.guid().safeParse(id).success;
const NO_VALIDO: EstadoForm = { ok: false, mensaje: "Aplicante no válido." };

/**
 * Todas las operaciones de colocación son funciones de Postgres que ejecutan una PERSONA administradora (sesión del
 * usuario, no service_role): así action_log guarda quién decidió. Aquí solo se valida el formulario y se llama a la base.
 */
async function llamar(fn: string, args: Record<string, unknown>, fd: FormData, ok: string, rutas: string[]): Promise<EstadoForm> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return estadoDb(error, fd);
  rutas.forEach((r) => revalidatePath(r));
  return { ok: true, mensaje: ok, valores: planoDeForm(fd) };
}
const RUTAS = (id?: string) => ["/admin/colocacion", ...(id ? [`/admin/colocacion/${id}`] : []), "/admin/unidades", "/admin"];

export async function iniciarColocacion(unidadId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(unidadId)) return { ok: false, mensaje: "Unidad no válida." };
  return llamar("set_unit_placement", { p_unidad: unidadId, p_activa: true }, fd, "La unidad quedó en colocación.", RUTAS());
}

export async function terminarColocacion(unidadId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(unidadId)) return { ok: false, mensaje: "Unidad no válida." };
  return llamar("set_unit_placement", { p_unidad: unidadId, p_activa: false }, fd, "La unidad volvió a «vacía».", RUTAS());
}

export async function crearAplicante(unidadId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(unidadId)) return { ok: false, mensaje: "Unidad no válida." };
  const parsed = aplicanteNuevoSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_applicant", {
    p_unidad: unidadId, p_nombre: parsed.data.nombre, p_telefono: parsed.data.telefono, p_email: parsed.data.email, p_renta_propuesta: parsed.data.renta_propuesta,
  });
  if (error) return estadoDb(error, fd);
  RUTAS().forEach((r) => revalidatePath(r));
  redirect(`/admin/colocacion/${data as string}`);
}

export async function guardarAplicante(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  const parsed = aplicanteDatosSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  return llamar("update_applicant", { p_id: id, p_datos: parsed.data }, fd, "Cambios guardados.", RUTAS(id));
}

export async function moverEtapa(id: string, etapa: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id) || !esEtapaPrevia(etapa)) return NO_VALIDO;
  return llamar("set_applicant_stage", { p_id: id, p_etapa: etapa }, fd, "Etapa actualizada.", RUTAS(id));
}

export async function subirDocumento(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  const tipo = String(fd.get("tipo") ?? "");
  if (!(TIPOS_DOCUMENTO as readonly string[]).includes(tipo)) return { ok: false, mensaje: "Selecciona el tipo de documento.", errores: { tipo: "Selecciona el tipo de documento" } };
  const archivo = archivoDeForm(fd, "archivo");
  if (!archivo) return { ok: false, mensaje: "Elige un archivo.", errores: { archivo: "Elige un archivo" } };
  const supabase = await createClient();
  const r = await subirArchivo(supabase, BUCKET, `aplicantes/${id}`, archivo, ["pdf", "jpeg", "png", "webp", "heic"]);
  if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { archivo: r.mensaje } };
  const { error } = await supabase.rpc("add_applicant_document", { p_id: id, p_tipo: tipo, p_path: r.path, p_nombre: archivo.name });
  if (error) {
    await borrarArchivo(supabase, BUCKET, r.path);
    return estadoDb(error, fd);
  }
  RUTAS(id).forEach((x) => revalidatePath(x));
  return { ok: true, mensaje: "Documento agregado." };
}

export async function quitarDocumento(id: string, path: string, _previo: EstadoForm, _fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_applicant_document", { p_id: id, p_path: path });
  if (error) return estadoDb(error, _fd);
  if (typeof data === "string") await borrarArchivo(supabase, BUCKET, data);
  RUTAS(id).forEach((x) => revalidatePath(x));
  return { ok: true, mensaje: "Documento quitado." };
}

/** Decisión HUMANA. `decision` = «aprobado» | «rechazado»; el motivo es obligatorio al rechazar o al aprobar sin cumplir las reglas (lo valida la base). */
export async function decidir(id: string, decision: "aprobado" | "rechazado", _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  const parsed = decisionSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  return llamar("decide_applicant", { p_id: id, p_decision: decision, p_motivo: parsed.data.motivo }, fd,
    decision === "aprobado" ? "Aplicante aprobado." : "Aplicante rechazado.", RUTAS(id));
}

export async function convertirEnContrato(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  const parsed = conversionSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const d = parsed.data;
  return llamar("convert_applicant_to_contract", {
    p_id: id, p_renta: d.renta_mensual, p_deposito: d.deposito, p_dia_pago: d.dia_pago, p_fecha_inicio: d.fecha_inicio, p_fecha_fin: d.fecha_fin,
  }, fd, "Se crearon el inquilino y el contrato (en borrador).", [...RUTAS(id), "/admin/contratos", "/admin/inquilinos"]);
}

export async function marcarEntregado(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return NO_VALIDO;
  return llamar("mark_applicant_delivered", { p_id: id }, fd, "Entrega registrada.", RUTAS(id));
}
