"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";

const idValido = (id: string) => z.guid().safeParse(id).success;
const refrescar = () => { revalidatePath("/admin/cobranza/pendientes"); revalidatePath("/admin/cobranza"); revalidatePath("/admin"); };

// Confirmar, rechazar, conciliar y descartar son decisiones de una PERSONA: las funciones de Postgres rechazan al sistema y a los agentes,
// y dejan en action_log quién decidió (approved_by).

export async function confirmarComprobante(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Comprobante no válido." };
  const { error } = await (await createClient()).rpc("confirm_payment_proof", { p_id: id });
  if (error) return estadoDb(error, fd);
  refrescar();
  return { ok: true, mensaje: "Pago confirmado." };
}

export async function rechazarComprobante(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Comprobante no válido." };
  const motivo = (planoDeForm(fd).motivo ?? "").trim();
  if (!motivo) return { ok: false, mensaje: "Indica el motivo del rechazo.", errores: { motivo: "Indica el motivo" }, valores: planoDeForm(fd) };
  const { error } = await (await createClient()).rpc("reject_payment_proof", { p_id: id, p_motivo: motivo });
  if (error) return estadoDb(error, fd);
  refrescar();
  return { ok: true, mensaje: "Comprobante rechazado." };
}

export async function conciliarPago(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const cargoId = planoDeForm(fd).cargo_id ?? "";
  if (!idValido(id)) return { ok: false, mensaje: "Pago no válido." };
  if (!idValido(cargoId)) return { ok: false, mensaje: "Elige el cargo al que corresponde.", errores: { cargo_id: "Elige un cargo" }, valores: planoDeForm(fd) };
  const { error } = await (await createClient()).rpc("assign_pending_payment", { p_id: id, p_cargo_id: cargoId });
  if (error) return estadoDb(error, fd);
  refrescar();
  return { ok: true, mensaje: "Pago aplicado al cargo." };
}

export async function descartarPago(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Pago no válido." };
  const motivo = (planoDeForm(fd).motivo ?? "").trim();
  if (!motivo) return { ok: false, mensaje: "Indica el motivo (por ejemplo, «devuelto al ordenante»).", errores: { motivo: "Indica el motivo" }, valores: planoDeForm(fd) };
  const { error } = await (await createClient()).rpc("discard_pending_payment", { p_id: id, p_motivo: motivo });
  if (error) return estadoDb(error, fd);
  refrescar();
  return { ok: true, mensaje: "Pago descartado." };
}
