import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";

export type EstadoMensaje = "borrador" | "aprobado" | "enviado" | "fallido" | "descartado";
export type Mensaje = {
  id: string; canal: "whatsapp"; destinatario: string; destinatarioNombre: string | null; plantilla: string; variables: Record<string, unknown>; cuerpo: string;
  estado: EstadoMensaje; creadoPor: "agent" | "human"; creadoPorId: string; aprobadoPor: string | null; aprobadoEn: string | null; enviadoEn: string | null;
  contratoId: string | null; cargoId: string | null; dedupeKey: string | null; proveedor: string | null; proveedorMsgId: string | null; error: string | null;
  intentos: number; motivoDescarte: string | null; creadoEn: string;
};
export type EntradaMensaje = {
  destinatario: string; plantilla: string; cuerpo: string; variables?: Record<string, unknown>; contratoId?: string | null; cargoId?: string | null;
  dedupeKey?: string | null; destinatarioNombre?: string | null;
};
/** Lo que necesita el proveedor de mensajería para enviar (lo que devuelve begin_message_send). */
export type MensajeParaEnviar = { id: string; canal: "whatsapp"; destinatario: string; plantilla: string; variables: Record<string, unknown>; cuerpo: string; cargoId: string | null; contratoId: string | null };

export const MINUTOS_MSG = { message_queued: 1, message_approved: 0.5, message_discarded: 0.5, message_sent: 0, message_failed: 0, message_retry: 0.5 } as const;

/** Los mensajes solo los lee un administrador (como su política RLS). */
export interface RepoMensajes {
  listar(actor: Actor, filtro?: { estado?: EstadoMensaje }): Promise<Mensaje[]>;
  obtener(actor: Actor, id: string): Promise<Mensaje | null>;
  /** Crea un BORRADOR. Lo pueden ejecutar agentes y el sistema. Idempotente por `dedupeKey`. */
  encolar(quien: Ejecutor, d: EntradaMensaje, minutos?: number | null): Promise<string>;
  /** Solo personas. Devuelve cuántos pasaron de borrador a aprobado (1–200 ids). */
  aprobar(quien: Ejecutor, ids: string[]): Promise<number>;
  descartar(quien: Ejecutor, id: string, motivo?: string | null): Promise<void>;
  reintentar(quien: Ejecutor, id: string): Promise<void>;
  /** La persona lo mandó ella misma desde WhatsApp: equivale a aprobar + enviar. */
  marcarEnviadoManual(quien: Ejecutor, id: string): Promise<void>;
  /** Solo el servidor: reserva el mensaje (sin doble envío); null si no está aprobado o alguien ya lo envía. */
  comenzarEnvio(id: string): Promise<MensajeParaEnviar | null>;
  marcarEnviado(sistema: Ejecutor, id: string, proveedor: string, proveedorMsgId?: string | null): Promise<void>;
  marcarFallido(sistema: Ejecutor, id: string, error: string): Promise<void>;
}
