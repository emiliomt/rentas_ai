"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { hoyMx } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { gastoCrearSchema, gastoEditarSchema } from "@/lib/validation/operacion";

const idValido = (id: string) => z.guid().safeParse(id).success;
const TIPOS = ["pdf", "jpeg", "png", "webp", "heic"] as const;

export async function crearGasto(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = gastoCrearSchema(hoyMx()).safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  let path: string | null = null;
  const archivo = archivoDeForm(fd, "comprobante");
  if (archivo) {
    const r = await subirArchivo(supabase, "comprobantes", `${parsed.data.unidad_id}/gastos`, archivo, [...TIPOS]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { comprobante: r.mensaje }, valores: planoDeForm(fd) };
    path = r.path;
  }
  const { error } = await supabase.rpc("register_expense", {
    p_unidad_id: parsed.data.unidad_id, p_concepto: parsed.data.concepto, p_categoria: parsed.data.categoria, p_monto: parsed.data.monto,
    p_fecha: parsed.data.fecha, p_proveedor: parsed.data.proveedor, p_cobrar: parsed.data.cobrar_a_propietario, p_comprobante_path: path,
  });
  if (error) {
    await borrarArchivo(supabase, "comprobantes", path);
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/gastos");
  redirect(`/admin/gastos?ok=creado&mes=${parsed.data.fecha.slice(0, 7)}`);
}

export async function actualizarGasto(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Gasto no válido." };
  const parsed = gastoEditarSchema(hoyMx()).safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: actual } = await supabase.from("gastos").select("unidad_id, comprobante_path, liquidacion_id").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, mensaje: "El gasto ya no existe.", valores: planoDeForm(fd) };
  if (actual.liquidacion_id) return { ok: false, mensaje: "Este gasto pertenece a una liquidación pagada y no se puede modificar.", valores: planoDeForm(fd) };

  let nuevoPath: string | undefined;
  const archivo = archivoDeForm(fd, "comprobante");
  if (archivo) {
    const r = await subirArchivo(supabase, "comprobantes", `${actual.unidad_id}/gastos`, archivo, [...TIPOS]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { comprobante: r.mensaje }, valores: planoDeForm(fd) };
    nuevoPath = r.path;
  }
  const { error } = await supabase.rpc("update_expense", {
    p_gasto_id: id, p_concepto: parsed.data.concepto, p_categoria: parsed.data.categoria, p_monto: parsed.data.monto, p_fecha: parsed.data.fecha,
    p_proveedor: parsed.data.proveedor, p_cobrar: parsed.data.cobrar_a_propietario, p_comprobante_path: nuevoPath ?? null, // null = conservar
  });
  if (error) {
    await borrarArchivo(supabase, "comprobantes", nuevoPath);
    return estadoDb(error, fd);
  }
  if (nuevoPath) await borrarArchivo(supabase, "comprobantes", actual.comprobante_path);
  revalidatePath("/admin/gastos");
  revalidatePath(`/admin/gastos/${id}`);
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarGasto(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Gasto no válido." };
  const supabase = await createClient();
  const { data: actual } = await supabase.from("gastos").select("comprobante_path").eq("id", id).maybeSingle();
  const { error } = await supabase.rpc("delete_expense", { p_gasto_id: id });
  if (error) return estadoDb(error, fd, "eliminar");
  await borrarArchivo(supabase, "comprobantes", actual?.comprobante_path);
  revalidatePath("/admin/gastos");
  redirect("/admin/gastos?ok=eliminado");
}
