import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";

export type CategoriaGasto = "mantenimiento" | "predial" | "agua" | "luz" | "legal" | "otro";
export type AprobacionGasto = "no_requerida" | "pendiente_aprobacion_propietario" | "aprobado" | "rechazado";
export type EstadoLiquidacion = "borrador" | "pagada";
export type TipoComisionLiq = "porcentaje" | "porcentaje_con_tope" | "fija";

export type Gasto = {
  id: string; unidadId: string; propietarioId: string; concepto: string; categoria: CategoriaGasto; monto: number; fecha: string;
  proveedor: string | null; comprobantePath: string | null; cobrarAPropietario: boolean; liquidacionId: string | null;
  aprobacion: AprobacionGasto; aprobacionPor: string | null; aprobacionEn: string | null; aprobacionNota: string | null;
};
export type EntradaGasto = {
  unidadId: string; concepto: string; categoria: CategoriaGasto; monto: number; fecha: string;
  proveedor?: string | null; cobrar?: boolean; comprobantePath?: string | null;
};
export type VistaAprobacion = {
  estado: "invalida" | "valida" | "usada" | "expirada"; decision?: string | null; expiraEn?: string;
  gasto?: { concepto: string; monto: number; fecha: string; categoria: CategoriaGasto; proveedor: string | null; propiedad: string; unidad: string; propietario: string };
};

export type Liquidacion = {
  id: string; propietarioId: string; periodo: string; rentasCobradas: number;
  comisionPct: number; comisionTipo: TipoComisionLiq; comisionValor: number; comisionTope: number | null; comision: number;
  gastos: number; saldoAnterior: number; neto: number; estado: EstadoLiquidacion;
  fechaPago: string | null; montoTransferido: number | null; referenciaPago: string | null;
};
export type ResultadoGeneracionLiq = {
  id: string; creada: boolean; rentasCobradas: number; comisionPct: number; comisionTipo: TipoComisionLiq; comision: number;
  gastos: number; saldoAnterior: number; neto: number; gastosPendientes: number; gastosPendientesMonto: number;
};
export type MovimientosLiquidables = {
  pagos: { pagoId: string; fecha: string; monto: number; unidadId: string; contratoId: string; liquidacionId: string | null }[];
  gastos: Gasto[];
};

export interface RepoGastos {
  listar(actor: Actor, filtro?: { unidadId?: string; aprobacion?: AprobacionGasto }): Promise<Gasto[]>;
  obtener(actor: Actor, id: string): Promise<Gasto | null>;
  /** Un gasto cobrable que supera el umbral queda `pendiente_aprobacion_propietario` y NO entra a la liquidación. */
  registrar(quien: Ejecutor, d: EntradaGasto, minutos?: number | null): Promise<string>;
  /** `comprobantePath` null/undefined = conservar el actual. Una aprobación solo vale para lo que el propietario vio. */
  actualizar(quien: Ejecutor, id: string, d: Omit<EntradaGasto, "unidadId">, minutos?: number | null): Promise<void>;
  eliminar(quien: Ejecutor, id: string, minutos?: number | null): Promise<void>;
  /** Devuelve el token EN CLARO (solo existe aquí; en la base solo se guarda su SHA-256). Un solo enlace vigente por gasto. */
  solicitarAprobacion(quien: Ejecutor, gastoId: string, dias?: number, minutos?: number | null): Promise<string>;
  /** Lo que ve el propietario al abrir el enlace, sin sesión. */
  consultarAprobacion(token: string): Promise<VistaAprobacion>;
  /** Decisión del propietario por enlace de un solo uso (sin sesión). Rechazar deja de cobrarle el gasto. */
  decidirAprobacion(token: string, decision: "aprobar" | "rechazar", nota?: string | null): Promise<"aprobado" | "rechazado">;
}

export interface RepoLiquidaciones {
  listar(actor: Actor, filtro?: { propietarioId?: string; estado?: EstadoLiquidacion }): Promise<Liquidacion[]>;
  obtener(actor: Actor, id: string): Promise<Liquidacion | null>;
  /** Base efectivo: todo lo cobrable SIN liquidar con fecha anterior al fin del periodo. Crea o recalcula el borrador. */
  generar(quien: Ejecutor, propietarioId: string, periodo: string, minutos?: number | null): Promise<ResultadoGeneracionLiq>;
  eliminarBorrador(quien: Ejecutor, id: string, minutos?: number | null): Promise<void>;
  /** Cierre atómico: verifica que el borrador siga vigente, estampa pagos y gastos y la marca pagada. */
  marcarPagada(quien: Ejecutor, id: string, fecha: string, montoTransferido?: number | null, referencia?: string | null): Promise<void>;
  /** Equivale a v_pagos_liquidables / v_gastos_liquidables del propietario (sin liquidar si `liquidacionId` es null). */
  movimientos(actor: Actor, filtro: { propietarioId: string; liquidacionId: string | null; hasta?: string }): Promise<MovimientosLiquidables>;
}

export const MINUTOS_LIQ = {
  expense_registered: 4, expense_updated: 2, expense_deleted: 1, expense_approval_requested: 2, expense_approved: 1, expense_rejected: 1,
  settlement_generated: 10, settlement_draft_deleted: 1, settlement_paid: 6,
} as const;
