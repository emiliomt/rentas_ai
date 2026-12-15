"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Decisión del propietario desde el enlace de un solo uso (sin sesión). El token es la única credencial: la función de la base
 * lo valida (hash, un solo uso, vigencia, gasto pendiente) y registra la decisión en action_log. Solo se decide con POST.
 */
export async function decidirGasto(token: string, fd: FormData): Promise<void> {
  const decision = fd.get("decision");
  const nota = String(fd.get("nota") ?? "").slice(0, 500);
  if (!/^[0-9a-f]{64}$/.test(token) || (decision !== "aprobar" && decision !== "rechazar")) redirect(`/aprobar/${encodeURIComponent(token)}`);
  let admin;
  try { admin = createAdminClient(); } catch { redirect(`/aprobar/${token}?err=config`); }
  const { error } = await admin.rpc("decide_expense_approval", { p_token: token, p_decision: decision, p_nota: nota || null });
  if (error && error.code !== "P0001") console.error("[aprobar] decide_expense_approval falló", error.code);
  redirect(`/aprobar/${token}${error ? "?err=1" : ""}`);
}
