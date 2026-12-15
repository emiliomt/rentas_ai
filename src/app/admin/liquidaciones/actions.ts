"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { hoyMx } from "@/lib/dates";
import { generarBorrador, periodoValido } from "@/lib/liquidaciones";
import { createClient } from "@/lib/supabase/server";
import { dineroOpcional, fechaIso, textoOpcional } from "@/lib/validation/comunes";

const idValido = (id: string) => z.guid().safeParse(id).success;

/** Desde la lista: genera (o recalcula) el borrador y va al detalle; si falla vuelve a la lista con un código. */
export async function generarLiquidacion(propietarioId: string, periodo: string): Promise<void> {
  await requireAdmin();
  const mes = periodoValido(periodo);
  const lista = `/admin/liquidaciones?mes=${(mes ?? periodo).slice(0, 7)}`;
  if (!idValido(propietarioId) || !mes) redirect(`${lista}&err=periodo`);
  const r = await generarBorrador(await createClient(), propietarioId, periodo); // 'YYYY-MM'; se revalida adentro
  if (!r.ok) redirect(`${lista}&err=${r.codigo}${r.codigo === "orden" ? `&p=${r.periodoPendiente}` : ""}`);
  revalidatePath("/admin/liquidaciones");
  redirect(`/admin/liquidaciones/${r.id}?ok=generada`);
}

/** Desde el detalle: recalcula con los movimientos de hoy. */
export async function recalcularLiquidacion(id: string): Promise<void> {
  await requireAdmin();
  if (!idValido(id)) redirect("/admin/liquidaciones");
  const supabase = await createClient();
  const { data: liq } = await supabase.from("liquidaciones").select("propietario_id, periodo").eq("id", id).maybeSingle();
  if (!liq) redirect("/admin/liquidaciones");
  const r = await generarBorrador(supabase, liq.propietario_id, (liq.periodo as string).slice(0, 7) + "");
  revalidatePath(`/admin/liquidaciones/${id}`);
  redirect(`/admin/liquidaciones/${id}?${r.ok ? "ok=recalculada" : `err=${r.codigo}${r.codigo === "orden" ? `&p=${r.periodoPendiente}` : ""}`}`);
}

const cierreSchema = z.object({ fecha_pago: fechaIso, monto_transferido: dineroOpcional(), referencia_pago: textoOpcional(120) });

/** Marca pagada de forma atómica en la base: registra fecha, monto transferido y referencia; verifica vigencia y estampa pagos y gastos. */
export async function marcarPagada(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Liquidación no válida." };
  const parsed = cierreSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  if (parsed.data.fecha_pago > hoyMx()) {
    return { ok: false, mensaje: "Revisa los campos marcados.", errores: { fecha_pago: "La fecha no puede ser futura" }, valores: planoDeForm(fd) };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("marcar_liquidacion_pagada", {
    p_id: id, p_fecha: parsed.data.fecha_pago, p_monto_transferido: parsed.data.monto_transferido, p_referencia: parsed.data.referencia_pago,
  });
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/liquidaciones");
  revalidatePath(`/admin/liquidaciones/${id}`);
  revalidatePath("/admin");
  redirect(`/admin/liquidaciones/${id}?ok=pagada`);
}

export async function eliminarBorrador(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Liquidación no válida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_settlement_draft", { p_liquidacion_id: id });
  if (error) return estadoDb(error, fd, "eliminar");
  revalidatePath("/admin/liquidaciones");
  redirect("/admin/liquidaciones");
}
