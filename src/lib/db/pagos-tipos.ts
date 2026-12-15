import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";

export type MetodoPago = "spei" | "efectivo" | "deposito" | "otro";
export type OrigenPago = "manual" | "webhook" | "comprobante" | "conciliacion";
export type TipoPendiente = "sin_match" | "excedente" | "comprobante";
export type EstadoPendiente = "pendiente" | "confirmado" | "rechazado" | "asignado" | "descartado";

export type Pago = {
  id: string; cargoId: string; contratoId: string; unidadId: string; propietarioId: string;
  monto: number; fecha: string; metodo: MetodoPago; comprobantePath: string | null;
  liquidacionId: string | null; referencia: string | null; origen: OrigenPago;
};
export type PagoPendiente = {
  id: string; tipo: TipoPendiente; estado: EstadoPendiente; contratoId: string | null; cargoId: string | null; clabe: string | null;
  monto: number; fecha: string; metodo: MetodoPago; referencia: string | null; comprobantePath: string | null;
  nota: string | null; motivo: string | null; pagoId: string | null; creadoPor: string; resueltoPor: string | null;
};

export type ResultadoConciliacion = {
  resultado: "conciliado" | "parcial" | "excedente" | "sin_match";
  pagos: string[]; aplicado: number; excedente: number; pendienteId: string | null; duplicado?: boolean;
};

export type EntradaPago = { cargoId: string; monto: number; fecha: string; metodo: MetodoPago; comprobantePath?: string | null };
export type EntradaWebhook = { clabe: string; monto: number; referencia: string; metodo?: MetodoPago; fecha?: string | null; payload?: Record<string, unknown> };

export interface RepoPagos {
  listar(actor: Actor, filtro?: { cargoId?: string; contratoId?: string }): Promise<Pago[]>;
  obtener(actor: Actor, id: string): Promise<Pago | null>;
  /** Pago manual (admin). No puede exceder el saldo del cargo ni tener fecha futura. */
  registrar(quien: Ejecutor, d: EntradaPago, minutos?: number | null): Promise<string>;
  /** No se puede si el pago ya pertenece a una liquidación pagada. */
  eliminar(quien: Ejecutor, id: string, minutos?: number | null): Promise<void>;
  /** Un depósito sobre UN cargo. Idempotente por (cargo, referencia). El excedente queda como pendiente. */
  marcarCargoPagado(quien: Ejecutor, d: { cargoId: string; monto: number; referencia: string; metodo?: MetodoPago; fecha?: string | null }, minutos?: number | null): Promise<ResultadoConciliacion & { saldoRestante: number }>;
  /** Webhook del proveedor: concilia por CLABE, FIFO sobre cargos abiertos; idempotente por referencia. */
  recibirWebhook(quien: Ejecutor, d: EntradaWebhook): Promise<ResultadoConciliacion>;

  listarPendientes(actor: Actor, filtro?: { estado?: EstadoPendiente }): Promise<PagoPendiente[]>;
  enviarComprobante(quien: Ejecutor, d: EntradaPago & { comprobantePath: string; nota?: string | null }, minutos?: number | null): Promise<string>;
  /** Decisiones de una PERSONA (`quien.tipo === "usuario"`): confirmar, rechazar, asignar y descartar. */
  confirmarComprobante(quien: Ejecutor, id: string, minutos?: number | null): Promise<string>;
  rechazarComprobante(quien: Ejecutor, id: string, motivo: string, minutos?: number | null): Promise<void>;
  asignarPendiente(quien: Ejecutor, id: string, cargoId: string, minutos?: number | null): Promise<{ pagoId: string; aplicado: number; resto: number }>;
  descartarPendiente(quien: Ejecutor, id: string, motivo: string, minutos?: number | null): Promise<void>;
}

export const MINUTOS_PAGOS = {
  payment_registered: 3, payment_deleted: 2, payment_unmatched: 0, payment_proof_submitted: 2, payment_proof_confirmed: 2,
  payment_proof_rejected: 1, pending_payment_assigned: 2, pending_payment_discarded: 1,
} as const;
