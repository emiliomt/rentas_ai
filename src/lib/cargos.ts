import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { planearCargos, type ContratoParaCargo } from "@/domain/cargos-mensuales";

export type ResultadoGeneracion =
  | { ok: true; periodo: string; creados: number; yaExistian: number; omitidos: number }
  | { ok: false; error: string };

/**
 * Genera los cargos de renta de un periodo para todos los contratos activos. Idempotente: se puede ejecutar
 * las veces que sea (cron, botón manual, reintentos) sin duplicar; el índice único (contrato, periodo) lo garantiza
 * incluso con ejecuciones simultáneas. Sirve con la sesión del admin (RLS) o con la service role (cron).
 */
export async function generarCargos(supabase: SupabaseClient, periodo: string): Promise<ResultadoGeneracion> {
  if (!/^\d{4}-\d{2}-01$/.test(periodo)) return { ok: false, error: "periodo inválido" };

  const [contratos, existentes] = await Promise.all([
    supabase.from("contratos").select("id, estado, renta_mensual, dia_pago, fecha_inicio, fecha_fin").eq("estado", "activo"),
    supabase.from("cargos").select("contrato_id").eq("periodo", periodo),
  ]);
  if (contratos.error || existentes.error) {
    console.error("[cargos] no se pudo leer contratos/cargos", contratos.error?.message ?? existentes.error?.message);
    return { ok: false, error: "no se pudieron leer los contratos" };
  }

  const ya = new Set((existentes.data ?? []).map((c) => c.contrato_id as string));
  const { nuevos, omitidos } = planearCargos((contratos.data ?? []) as unknown as ContratoParaCargo[], periodo, ya);

  let creados = 0;
  if (nuevos.length) {
    const { data, error } = await supabase.from("cargos").upsert(nuevos, { onConflict: "contrato_id,periodo", ignoreDuplicates: true }).select("id");
    if (error) {
      console.error("[cargos] no se pudieron crear los cargos", error.code, error.message);
      return { ok: false, error: "no se pudieron crear los cargos" };
    }
    creados = data?.length ?? 0;
  }
  return {
    ok: true, periodo, creados,
    yaExistian: ya.size + (nuevos.length - creados), // lo previo + lo que otra ejecución creó en paralelo
    omitidos: omitidos.filter((o) => o.motivo !== "ya-existia" && o.motivo !== "no-activo").length,
  };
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
