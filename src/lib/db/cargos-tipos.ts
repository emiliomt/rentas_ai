import type { Actor } from "./tipos";

export type EstadoCargo = "pendiente" | "pagado" | "parcial" | "vencido";
export type Cargo = {
  id: string; contratoId: string; unidadId: string; propietarioId: string;
  periodo: string; monto: number; vence: string; estado: EstadoCargo; recordatoriosEnviados: number;
};
export type CargoConSaldo = Cargo & { pagado: number };

/** Quién ejecuta una operación de escritura (equivale a contexto_actor del SQL). La autorización la decide la capa de arriba. */
export type Ejecutor = { tipo: "usuario" | "agente" | "cron" | "webhook"; id: string | null };

export type ResultadoGeneracion = { periodo: string; creados: number; yaExistian: number; omitidos: number };

export interface RepoCargos {
  listar(actor: Actor, filtro?: { periodo?: string; contratoId?: string; estado?: EstadoCargo }): Promise<CargoConSaldo[]>;
  obtener(actor: Actor, id: string): Promise<CargoConSaldo | null>;
  /** Genera los cargos del periodo para los contratos activos. Idempotente. */
  generar(quien: Ejecutor, periodo: string, minutos?: number | null): Promise<ResultadoGeneracion>;
  actualizar(quien: Ejecutor, id: string, cambios: { monto: number; vence: string }, minutos?: number | null): Promise<void>;
  eliminar(quien: Ejecutor, id: string, minutos?: number | null): Promise<void>;
  /** Cron diario: recalcula el estado de los cargos no pagados. Devuelve cuántos cambiaron. */
  actualizarEstados(): Promise<number>;
}

/** Minutos por defecto por tipo de acción (espejo de la tabla action_minutes). */
export const MINUTOS_ACCION = { charges_generated: 5, charge_created: 0, charge_updated: 2, charge_deleted: 1, charge_states_updated: 0 } as const;
