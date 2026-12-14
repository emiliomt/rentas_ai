"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { hoyMx } from "@/lib/dates";
import { saldoCentavos } from "@/domain/cobranza";
import { generarCargos } from "@/lib/cargos";
import { periodoValido } from "@/lib/liquidaciones";
import { createClient } from "@/lib/supabase/server";
import { cargoSchema, pagoSchema } from "@/lib/validation/operacion";

const idValido = (id: string) => z.guid().safeParse(id).success;

// Todo lo que cambia dinero o estados pasa por funciones de Postgres (RPC): validan, aplican y dejan registro en action_log.

export async function registrarPago(cargoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };

  const supabase = await createClient();
  const { data: cargo } = await supabase.from("cargos").select("id, monto, contratos(unidad_id), pagos(monto)").eq("id", cargoId).maybeSingle();
  if (!cargo) return { ok: false, mensaje: "El cargo ya no existe." };
  const unidadId = un(cargo.contratos as { unidad_id: string } | { unidad_id: string }[] | null)?.unidad_id;
  if (!unidadId) return { ok: false, mensaje: "El cargo no tiene contrato." };

  const saldo = saldoCentavos({ monto: cargo.monto, pagos: cargo.pagos ?? [] });
  if (saldo <= 0) return { ok: false, mensaje: "Este cargo ya está pagado por completo.", valores: planoDeForm(fd) };

  const parsed = pagoSchema({ saldoCentavos: saldo, hoy: hoyMx() }).safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  let path: string | null = null;
  const archivo = archivoDeForm(fd, "comprobante");
  if (archivo) {
    const r = await subirArchivo(supabase, "comprobantes", `${unidadId}/pagos`, archivo, ["pdf", "jpeg", "png", "webp", "heic"]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { comprobante: r.mensaje }, valores: planoDeForm(fd) };
    path = r.path;
  }

  const { error } = await supabase.rpc("register_payment", {
    p_cargo_id: cargoId, p_monto: parsed.data.monto, p_fecha: parsed.data.fecha, p_metodo: parsed.data.metodo, p_comprobante_path: path,
  });
  if (error) {
    await borrarArchivo(supabase, "comprobantes", path);
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza/${cargoId}?ok=pago`);
}

/** Comprobante que llega por fuera (efectivo, foto de transferencia): queda «por verificar»; el cargo NO cambia hasta que una persona lo confirme. */
export async function registrarComprobante(cargoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };
  const supabase = await createClient();
  const { data: cargo } = await supabase.from("cargos").select("id, monto, contratos(unidad_id), pagos(monto)").eq("id", cargoId).maybeSingle();
  if (!cargo) return { ok: false, mensaje: "El cargo ya no existe." };
  const unidadId = un(cargo.contratos as { unidad_id: string } | { unidad_id: string }[] | null)?.unidad_id;
  if (!unidadId) return { ok: false, mensaje: "El cargo no tiene contrato." };
  const saldo = saldoCentavos({ monto: cargo.monto, pagos: cargo.pagos ?? [] });
  if (saldo <= 0) return { ok: false, mensaje: "Este cargo ya está pagado por completo.", valores: planoDeForm(fd) };

  const parsed = pagoSchema({ saldoCentavos: saldo, hoy: hoyMx() }).safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const archivo = archivoDeForm(fd, "comprobante");
  if (!archivo) return { ok: false, mensaje: "Adjunta el comprobante.", errores: { comprobante: "Adjunta la foto o el PDF del comprobante" }, valores: planoDeForm(fd) };
  const r = await subirArchivo(supabase, "comprobantes", `${unidadId}/pagos`, archivo, ["pdf", "jpeg", "png", "webp", "heic"]);
  if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { comprobante: r.mensaje }, valores: planoDeForm(fd) };

  const { error } = await supabase.rpc("submit_payment_proof", {
    p_cargo_id: cargoId, p_monto: parsed.data.monto, p_fecha: parsed.data.fecha, p_metodo: parsed.data.metodo, p_comprobante_path: r.path,
    p_nota: (planoDeForm(fd).nota ?? "").trim() || null,
  });
  if (error) {
    await borrarArchivo(supabase, "comprobantes", r.path);
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/cobranza");
  redirect(`/admin/cobranza/${cargoId}?ok=comprobante`);
}

export async function eliminarPago(cargoId: string, pagoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId) || !idValido(pagoId)) return { ok: false, mensaje: "Pago no válido." };
  const supabase = await createClient();
  const { data: pago } = await supabase.from("pagos").select("comprobante_path").eq("id", pagoId).eq("cargo_id", cargoId).maybeSingle();
  if (!pago) return { ok: false, mensaje: "El pago ya no existe." };
  const { error } = await supabase.rpc("delete_payment", { p_pago_id: pagoId });
  if (error) return estadoDb(error, fd, "eliminar");
  await borrarArchivo(supabase, "comprobantes", pago.comprobante_path);
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza/${cargoId}?ok=pago-eliminado`);
}

/** Botón «Generar cargos» de Cobranza: misma función de Postgres que el cron, con la sesión del admin. Idempotente. */
export async function generarCargosDelMes(periodo: string): Promise<void> {
  await requireAdmin();
  const mes = periodoValido(periodo);
  if (!mes) redirect("/admin/cobranza");
  const r = await generarCargos(await createClient(), mes);
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  const base = `/admin/cobranza?mes=${mes.slice(0, 7)}`;
  redirect(r.ok ? `${base}&ok=generados&n=${r.creados}&e=${r.yaExistian}&o=${r.omitidos}` : `${base}&err=generar`);
}

/** Ajuste puntual de un cargo (prorrateo o descuento acordado). La función impide bajar el monto de lo ya pagado. */
export async function actualizarCargo(cargoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };
  const parsed = cargoSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_charge", { p_cargo_id: cargoId, p_monto: parsed.data.monto, p_vence: parsed.data.vence });
  if (error) {
    // «Ya se pagó más que eso…» se muestra junto al campo monto.
    if (error.code === "P0001" && error.message.startsWith("Ya se pagó")) {
      return { ok: false, mensaje: "Revisa los campos marcados.", errores: { monto: error.message }, valores: planoDeForm(fd) };
    }
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/cobranza");
  revalidatePath(`/admin/cobranza/${cargoId}`);
  revalidatePath("/admin");
  return { ok: true, mensaje: "Cargo actualizado.", valores: planoDeForm(fd) };
}

export async function eliminarCargo(cargoId: string, periodo: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_charge", { p_cargo_id: cargoId });
  if (error) return estadoDb(error, fd, "eliminar");
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza?mes=${periodo.slice(0, 7)}`);
}
