/**
 * Rieles de cobro: interfaz hacia el proveedor que da las CLABE y avisa de los depósitos (STP, Conekta, etc.).
 * El sistema NO depende de credenciales reales: hoy corre `MockPaymentProvider`; cuando haya proveedor se escribe
 * otra implementación de esta interfaz y se activa con PAYMENT_PROVIDER, sin tocar la conciliación (que vive en Postgres).
 */
export type MetodoPago = "spei" | "efectivo" | "deposito" | "otro";

/** Un depósito ya verificado y normalizado, listo para conciliar. */
export type EventoPago = {
  /** Identificador único del movimiento en el proveedor (clave de idempotencia). */
  referencia: string;
  clabe: string;
  /** Pesos (no centavos), con dos decimales como máximo. */
  monto: number;
  /** AAAA-MM-DD en America/Monterrey; si falta, la base usa «hoy». */
  fecha?: string;
  metodo: MetodoPago;
  /** Datos originales (ordenante, banco…) para auditoría. Nunca incluye secretos. */
  crudo: Record<string, unknown>;
};

export type Movimiento = {
  referencia: string;
  clabe: string;
  monto: number;
  /** Resultado de la conciliación que guardó Postgres (null si aún no se procesó). */
  resultado: Record<string, unknown> | null;
  recibidoEn: string;
};

export class ErrorWebhook extends Error {
  constructor(readonly estado: 400 | 401 | 503, mensaje: string) {
    super(mensaje);
    this.name = "ErrorWebhook";
  }
}

export interface PaymentProvider {
  readonly nombre: string;
  /** Pide al proveedor una CLABE única para el contrato. */
  asignarClabe(contrato: { id: string }): Promise<{ clabe: string; proveedor: string }>;
  /** Verifica la autenticidad del aviso (firma) y lo normaliza. Lanza ErrorWebhook si no es válido. */
  recibirWebhook(encabezados: { get(nombre: string): string | null }, cuerpo: string): Promise<EventoPago>;
  /** Consulta un movimiento por su referencia. */
  consultarMovimiento(referencia: string): Promise<Movimiento | null>;
}
