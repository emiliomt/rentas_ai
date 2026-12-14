import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ResultadoGeneracion =
  | { ok: true; periodo: string; creados: number; yaExistian: number; omitidos: number }
  | { ok: false; error: string };

/**
 * Genera los cargos de renta de un periodo para todos los contratos activos llamando a la función de Postgres
 * `generate_charges` (la regla de vigencia, la idempotencia y el registro en action_log viven en la base).
 * Sirve con la sesión del admin (persona) o con la service role (cron: se identifica como `system:<actor>`).
 */
export async function generarCargos(supabase: SupabaseClient, periodo: string, actor?: string): Promise<ResultadoGeneracion> {
  if (!/^\d{4}-\d{2}-01$/.test(periodo)) return { ok: false, error: "periodo inválido" };
  const { data, error } = await supabase.rpc("generate_charges", { p_periodo: periodo, p_actor_id: actor ?? null });
  if (error || !data) {
    console.error("[cargos] generate_charges falló", error?.code, error?.message);
    return { ok: false, error: error?.code === "P0001" ? error.message : "no se pudieron generar los cargos" };
  }
  const r = data as { periodo: string; creados: number; ya_existian: number; omitidos: number };
  return { ok: true, periodo: r.periodo, creados: r.creados, yaExistian: r.ya_existian, omitidos: r.omitidos };
}

/** Recalcula el estado de todos los cargos no pagados (vencido tras día de pago + gracia). Solo service role. */
export async function actualizarVencidos(adminClient: SupabaseClient): Promise<{ ok: true; actualizados: number } | { ok: false; error: string }> {
  const { data, error } = await adminClient.rpc("actualizar_estados_cargos");
  if (error) {
    console.error("[cargos] actualizar_estados_cargos falló", error.code, error.message);
    return { ok: false, error: "no se pudieron actualizar los estados" };
  }
  return { ok: true, actualizados: Number(data ?? 0) };
}
