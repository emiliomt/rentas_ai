"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const TIPOS = z.enum(["aviso_previo", "vence_hoy", "atrasado"]);

/** Marca que el recordatorio de hoy ya se envió (a mano, por WhatsApp). Idempotente; suma al contador del cargo. */
export async function marcarEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!z.guid().safeParse(cargoId).success || !t.success) return;
  const { error } = await (await createClient()).rpc("register_reminder_sent", { p_cargo_id: cargoId, p_tipo: t.data });
  if (error) console.error("[recordatorios] register_reminder_sent falló", error.code, error.message);
  revalidatePath("/admin/recordatorios");
}

export async function deshacerEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!z.guid().safeParse(cargoId).success || !t.success) return;
  const { error } = await (await createClient()).rpc("undo_reminder_sent", { p_cargo_id: cargoId, p_tipo: t.data });
  if (error) console.error("[recordatorios] undo_reminder_sent falló", error.code, error.message);
  revalidatePath("/admin/recordatorios");
}
