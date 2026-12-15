import type { Actor } from "./tipos";
import { MINUTOS_ACCION } from "./cargos-tipos";
import { MINUTOS_PAGOS } from "./pagos-tipos";
import { MINUTOS_LIQ } from "./liquidacion-tipos";
import { MINUTOS_INC } from "./incidencias-tipos";
import { MINUTOS_MSG } from "./mensajes-tipos";
import { MINUTOS_COLOCACION } from "./colocacion-tipos";

/** Espejo de la tabla `action_minutes`: minutos estimados por tipo de acción. Una prueba lo compara con las migraciones. */
export const MINUTOS_POR_ACCION: Readonly<Record<string, number>> = {
  ...MINUTOS_ACCION, ...MINUTOS_PAGOS, ...MINUTOS_LIQ, ...MINUTOS_INC, ...MINUTOS_MSG, ...MINUTOS_COLOCACION,
  reminder_marked_sent: 1, reminder_unmarked: 0, clabe_assigned: 2,
};

export type Accion = {
  id: string; unidadId: string | null; contratoId: string | null; actorTipo: "human" | "agent"; actorId: string; tipo: string; minutos: number;
  aprobadoPor: string | null; payload: Record<string, unknown>; creadoEn: string;
};
export type FiltroBitacora = { unidadId?: string; contratoId?: string; tipo?: string; desde?: string; hasta?: string; limite?: number };
export type ResumenMinutos = {
  totalMinutos: number; acciones: number; porActor: { human: number; agent: number };
  porTipo: { tipo: string; acciones: number; minutos: number }[];
};
export const LIMITE_BITACORA = 500;

/**
 * Bitácora de acciones: solo se LEE desde aquí (la escritura la hace cada operación en su misma transacción) y solo la ve un
 * administrador (el propietario no tiene acceso). `desde` incluye, `hasta` excluye (ISO 8601).
 */
export interface RepoBitacora {
  listar(actor: Actor, filtro?: FiltroBitacora): Promise<Accion[]>;
  resumenMinutos(actor: Actor, rango?: { desde?: string; hasta?: string }): Promise<ResumenMinutos>;
}
