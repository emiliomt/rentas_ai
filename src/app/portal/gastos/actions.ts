"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePropietario } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * El propietario aprueba o rechaza desde su portal un gasto grande pendiente. Mismo efecto y misma regla que el enlace:
 * lo valida y registra la función de la base (decide_expense_approval_owner), que impide decidir dos veces.
 */
export async function decidirGastoPortal(gastoId: string, fd: FormData): Promise<void> {
  await requirePropietario();
  const decision = fd.get("decision");
  const nota = String(fd.get("nota") ?? "").slice(0, 500);
  const mes = String(fd.get("mes") ?? "");
  const volver = (q: string) => redirect(`/portal/gastos?${mes ? `mes=${encodeURIComponent(mes)}&` : ""}${q}`);
  if (!UUID.test(gastoId) || (decision !== "aprobar" && decision !== "rechazar")) volver("err=1");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("decide_expense_approval_owner", { p_gasto_id: gastoId, p_decision: decision, p_nota: nota || null });
  if (error && error.code !== "P0001") console.error("[portal] decide_expense_approval_owner falló", error.code);
  revalidatePath("/portal/gastos");
  if (error) volver(error.code === "P0001" ? `err=${encodeURIComponent(error.message)}` : "err=1");
  volver(`ok=${data === "aprobado" ? "aprobado" : "rechazado"}`);
}
