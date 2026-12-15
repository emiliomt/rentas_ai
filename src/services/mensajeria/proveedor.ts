/**
 * Mensajería saliente: interfaz hacia el canal de envío (WhatsApp Cloud API). El sistema NO depende de credenciales
 * reales: hoy corre `DryRunMessagingProvider` (solo registra). Cuando haya cuenta de WhatsApp Business se escribe otra
 * implementación de esta interfaz y se activa con MESSAGING_PROVIDER; la cola y las aprobaciones (Postgres) no cambian.
 */
export type MensajeSaliente = {
  id: string;
  canal: "whatsapp";
  /** Formato wa.me: código de país + número, solo dígitos (52 + 10 dígitos en México). */
  destinatario: string;
  plantilla: string;
  variables: Record<string, unknown>;
  cuerpo: string;
};

export type ResultadoEnvio =
  | { ok: true; proveedor: string; idProveedor: string | null }
  | { ok: false; error: string };

export interface MessagingProvider {
  readonly nombre: string;
  /** true si el mensaje realmente sale al destinatario (false en dry-run): la interfaz lo avisa al operador. */
  readonly entregaReal: boolean;
  /** No lanza: un fallo es un `ok: false` con un motivo legible (se guarda en la cola). */
  enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio>;
}
