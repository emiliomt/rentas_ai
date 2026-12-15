import type { SupabaseClient } from "@supabase/supabase-js";
import { errorDeFuncion } from "./cargos-supabase";
import type { MarcaRecordatorio, RepoRecordatorios } from "./recordatorios-tipos";

/** Actual: lectura bajo RLS (solo administradores); marcar/deshacer por las funciones SQL. */
export function repositorioRecordatoriosSupabase(sb: SupabaseClient): RepoRecordatorios {
  async function rpc(nombre: string, args: Record<string, unknown>): Promise<number> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return Number(data);
  }
  return {
    async marcasDelDia(_a, fecha) {
      const { data, error } = await sb.from("recordatorios_log").select("cargo_id, tipo, fecha, marcado_enviado_en").eq("fecha", fecha);
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as { cargo_id: string; tipo: MarcaRecordatorio["tipo"]; fecha: string; marcado_enviado_en: string | null }[])
        .map((f) => ({ cargoId: f.cargo_id, tipo: f.tipo, fecha: f.fecha, marcadoEnviadoEn: f.marcado_enviado_en }))
        .sort((x, y) => x.cargoId.localeCompare(y.cargoId) || x.tipo.localeCompare(y.tipo));
    },
    marcarEnviado: (q, cargoId, tipo, minutos = null) => rpc("register_reminder_sent", { p_cargo_id: cargoId, p_tipo: tipo, p_actor_id: q.id, p_minutes: minutos }),
    deshacer: (q, cargoId, tipo, minutos = null) => rpc("undo_reminder_sent", { p_cargo_id: cargoId, p_tipo: tipo, p_actor_id: q.id, p_minutes: minutos }),
  };
}
