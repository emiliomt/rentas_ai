"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { hoyMx } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";

const TIPOS = z.enum(["aviso_previo", "vence_hoy", "atrasado"]);

/** Marca que el recordatorio de hoy ya se envió (a mano, por WhatsApp). Idempotente. */
export async function marcarEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!z.guid().safeParse(cargoId).success || !t.success) return;
  const supabase = await createClient();
  await supabase.from("recordatorios_log").upsert(
    { cargo_id: cargoId, tipo: t.data, fecha: hoyMx(), marcado_enviado_en: new Date().toISOString() },
    { onConflict: "cargo_id,tipo,fecha", ignoreDuplicates: true },
  );
  revalidatePath("/admin/recordatorios");
}

export async function deshacerEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!z.guid().safeParse(cargoId).success || !t.success) return;
  const supabase = await createClient();
  await supabase.from("recordatorios_log").delete().eq("cargo_id", cargoId).eq("tipo", t.data).eq("fecha", hoyMx());
  revalidatePath("/admin/recordatorios");
}
