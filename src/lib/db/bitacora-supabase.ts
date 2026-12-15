import type { SupabaseClient } from "@supabase/supabase-js";
import { errorDeFuncion } from "./cargos-supabase";
import { LIMITE_BITACORA, type Accion, type FiltroBitacora, type RepoBitacora, type ResumenMinutos } from "./bitacora-tipos";

type Fila = {
  id: string; unit_id: string | null; contract_id: string | null; actor_type: "human" | "agent"; actor_id: string; action_type: string; minutes: number | string;
  approved_by: string | null; payload: Record<string, unknown>; created_at: string;
};
const COLS = "id, unit_id, contract_id, actor_type, actor_id, action_type, minutes, approved_by, payload, created_at";
const aAccion = (f: Fila): Accion => ({
  id: f.id, unidadId: f.unit_id, contratoId: f.contract_id, actorTipo: f.actor_type, actorId: f.actor_id, tipo: f.action_type, minutos: Number(f.minutes),
  aprobadoPor: f.approved_by, payload: f.payload, creadoEn: f.created_at,
});
const PAGINA = 1000;

/** Actual: lectura bajo RLS (solo administradores). La escritura la hace `log_action` dentro de cada función SQL. */
export function repositorioBitacoraSupabase(sb: SupabaseClient): RepoBitacora {
  return {
    async listar(_a, f: FiltroBitacora = {}) {
      let q = sb.from("action_log").select(COLS).order("created_at", { ascending: false }).order("id", { ascending: false });
      if (f.unidadId) q = q.eq("unit_id", f.unidadId);
      if (f.contratoId) q = q.eq("contract_id", f.contratoId);
      if (f.tipo) q = q.eq("action_type", f.tipo);
      if (f.desde) q = q.gte("created_at", f.desde);
      if (f.hasta) q = q.lt("created_at", f.hasta);
      q = q.limit(Math.min(Math.max(Math.trunc(f.limite ?? 100), 1), LIMITE_BITACORA));
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as Fila[]).map(aAccion);
    },
    async resumenMinutos(_a, r): Promise<ResumenMinutos> {
      const res: ResumenMinutos = { totalMinutos: 0, acciones: 0, porActor: { human: 0, agent: 0 }, porTipo: [] };
      const porTipo = new Map<string, { tipo: string; acciones: number; minutos: number }>();
      for (let desde = 0; ; desde += PAGINA) {
        let q = sb.from("action_log").select("action_type, actor_type, minutes").order("created_at", { ascending: true }).order("id", { ascending: true }).range(desde, desde + PAGINA - 1);
        if (r?.desde) q = q.gte("created_at", r.desde);
        if (r?.hasta) q = q.lt("created_at", r.hasta);
        const { data, error } = await q;
        if (error) throw errorDeFuncion(error);
        const filas = (data ?? []) as unknown as { action_type: string; actor_type: "human" | "agent"; minutes: number | string }[];
        for (const f of filas) {
          const m = Number(f.minutes), t = porTipo.get(f.action_type) ?? { tipo: f.action_type, acciones: 0, minutos: 0 };
          t.acciones++; t.minutos += m; porTipo.set(f.action_type, t);
          res.porActor[f.actor_type] += m; res.totalMinutos += m; res.acciones++;
        }
        if (filas.length < PAGINA) break;
      }
      res.porTipo = [...porTipo.values()].sort((x, y) => y.minutos - x.minutos || x.tipo.localeCompare(y.tipo));
      return res;
    },
  };
}
