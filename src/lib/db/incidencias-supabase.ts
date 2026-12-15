import type { SupabaseClient } from "@supabase/supabase-js";
import { errorDeFuncion } from "./cargos-supabase";
import type { EstadoIncidencia, Incidencia, Prioridad, RepoIncidencias } from "./incidencias-tipos";

type Anidado = { [k: string]: unknown };
const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
type Fila = {
  id: string; unidad_id: string; descripcion: string; prioridad: Prioridad; estado: EstadoIncidencia; fotos: string[] | null; fecha: string;
  resuelta_en: string | null; unidades: unknown;
};
const COLS = "id, unidad_id, descripcion, prioridad, estado, fotos, fecha, resuelta_en, unidades(propiedades(propietario_id))";
const aIncidencia = (f: Fila): Incidencia => ({
  id: f.id, unidadId: f.unidad_id, descripcion: f.descripcion, prioridad: f.prioridad, estado: f.estado, fotos: f.fotos ?? [], fecha: f.fecha, resueltaEn: f.resuelta_en,
  propietarioId: ((uno(uno(f.unidades as Anidado | Anidado[] | null)?.propiedades as Anidado | Anidado[] | null)?.propietario_id as string | undefined) ?? ""),
});

/** Actual: lectura bajo RLS (el propietario ve las de sus unidades); toda escritura por las funciones SQL. */
export function repositorioIncidenciasSupabase(sb: SupabaseClient): RepoIncidencias {
  async function rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return data;
  }
  return {
    async listar(_a, filtro) {
      let q = sb.from("incidencias").select(COLS).order("fecha", { ascending: false });
      if (filtro?.unidadId) q = q.eq("unidad_id", filtro.unidadId);
      if (filtro?.estado) q = q.eq("estado", filtro.estado);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as Fila[]).map(aIncidencia).sort((x, y) => y.fecha.localeCompare(x.fecha) || x.id.localeCompare(y.id));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("incidencias").select(COLS).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aIncidencia(data as unknown as Fila) : null;
    },
    async crear(q, d, minutos = null) {
      return (await rpc("create_incident", { p_unidad_id: d.unidadId, p_descripcion: d.descripcion, p_prioridad: d.prioridad ?? "media", p_fotos: d.fotos ?? [], p_actor_id: q.id, p_minutes: minutos })) as string;
    },
    async actualizar(q, id, d, minutos = null) {
      await rpc("update_incident", { p_incidencia_id: id, p_descripcion: d.descripcion, p_prioridad: d.prioridad, p_estado: d.estado, p_fotos: d.fotos ?? null, p_actor_id: q.id, p_minutes: minutos });
    },
    async eliminar(q, id, minutos = null) { await rpc("delete_incident", { p_incidencia_id: id, p_actor_id: q.id, p_minutes: minutos }); },
  };
}
