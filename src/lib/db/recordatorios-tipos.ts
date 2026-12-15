import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import type { TipoRecordatorio } from "@/domain/recordatorios";

export type MarcaRecordatorio = { cargoId: string; tipo: TipoRecordatorio; fecha: string; marcadoEnviadoEn: string | null };
export const TIPOS_RECORDATORIO: readonly TipoRecordatorio[] = ["aviso_previo", "vence_hoy", "atrasado"];

/**
 * Marca manual de «ya envié este recordatorio» (el mensaje se manda a mano; aquí no se envía nada).
 * Una marca por (cargo, tipo, día); solo la primera del día suma al contador del cargo. Solo la lee un administrador.
 */
export interface RepoRecordatorios {
  marcasDelDia(actor: Actor, fecha: string): Promise<MarcaRecordatorio[]>;
  /** Devuelve el total de recordatorios enviados del cargo. Idempotente en el día. */
  marcarEnviado(quien: Ejecutor, cargoId: string, tipo: TipoRecordatorio, minutos?: number | null): Promise<number>;
  deshacer(quien: Ejecutor, cargoId: string, tipo: TipoRecordatorio, minutos?: number | null): Promise<number>;
}
