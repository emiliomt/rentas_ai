import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";

export type Prioridad = "baja" | "media" | "alta" | "urgente";
export type EstadoIncidencia = "abierta" | "en_proceso" | "resuelta" | "cerrada";
export type Incidencia = {
  id: string; unidadId: string; propietarioId: string; descripcion: string; prioridad: Prioridad; estado: EstadoIncidencia;
  fotos: string[]; fecha: string; resueltaEn: string | null;
};
export type EntradaIncidencia = { unidadId: string; descripcion: string; prioridad?: Prioridad; fotos?: string[] };
export type CambioIncidencia = { descripcion: string; prioridad: Prioridad; estado: EstadoIncidencia; fotos?: string[] | null };

/** Minutos por defecto (tabla action_minutes). */
export const MINUTOS_INC = { incident_created: 5, incident_updated: 2, incident_deleted: 1 } as const;

export interface RepoIncidencias {
  listar(actor: Actor, filtro?: { unidadId?: string; estado?: EstadoIncidencia }): Promise<Incidencia[]>;
  obtener(actor: Actor, id: string): Promise<Incidencia | null>;
  /** También lo puede ejecutar un agente (n8n): es la única escritura permitida al rol `agent` en esta área. */
  crear(quien: Ejecutor, d: EntradaIncidencia, minutos?: number | null): Promise<string>;
  /** `fotos: null/undefined` conserva las actuales. */
  actualizar(quien: Ejecutor, id: string, d: CambioIncidencia, minutos?: number | null): Promise<void>;
  eliminar(quien: Ejecutor, id: string, minutos?: number | null): Promise<void>;
}
