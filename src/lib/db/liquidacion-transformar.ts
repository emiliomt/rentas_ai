import { aCentavos } from "./transformar.ts";
import type { DocAprobacionGasto, DocGasto, DocLiquidacion } from "./liquidacion-mongo.ts";

export type FilaGasto = {
  id: string; unidad_id: string; concepto: string; categoria: string; monto: number | string; fecha: string; proveedor: string | null;
  comprobante_path: string | null; cobrar_a_propietario: boolean; registrado_por: string | null; liquidacion_id: string | null;
  aprobacion: string; aprobacion_por: string | null; aprobacion_en: string | null; aprobacion_nota: string | null; created_at: string;
};
export type FilaAprobacion = {
  id: string; gasto_id: string; token_hash: string; expira_en: string; usada_en: string | null; decision: string | null; creada_por: string; created_at: string;
};
export type FilaLiquidacion = {
  id: string; propietario_id: string; periodo: string; rentas_cobradas: number | string; comision_pct: number | string; comision_tipo: string;
  comision_valor: number | string; comision_tope: number | string | null; comision: number | string; gastos: number | string; saldo_anterior: number | string;
  neto: number | string; estado: string; fecha_pago: string | null; pagada_por: string | null; monto_transferido: number | string | null;
  referencia_pago: string | null; created_at: string; updated_at: string;
};

/** `propietarioId` se desnormaliza (unidad → propiedad → propietario): reemplaza a RLS. */
export const docDeGastoFila = (f: FilaGasto, propietarioId: string): DocGasto => ({
  _id: f.id, unidadId: f.unidad_id, propietarioId, concepto: f.concepto, categoria: f.categoria as DocGasto["categoria"], montoCentavos: aCentavos(f.monto),
  fecha: f.fecha, proveedor: f.proveedor, comprobantePath: f.comprobante_path, cobrarAPropietario: f.cobrar_a_propietario, registradoPor: f.registrado_por,
  liquidacionId: f.liquidacion_id, aprobacion: f.aprobacion as DocGasto["aprobacion"], aprobacionPor: f.aprobacion_por, aprobacionEn: f.aprobacion_en,
  aprobacionNota: f.aprobacion_nota, creadoEn: f.created_at,
});
export const docDeAprobacionFila = (f: FilaAprobacion): DocAprobacionGasto => ({
  _id: f.id, gastoId: f.gasto_id, tokenHash: f.token_hash, expiraEn: f.expira_en, usadaEn: f.usada_en,
  decision: f.decision as DocAprobacionGasto["decision"], creadaPor: f.creada_por, creadoEn: f.created_at,
});
export const docDeLiquidacionFila = (f: FilaLiquidacion): DocLiquidacion => ({
  _id: f.id, propietarioId: f.propietario_id, periodo: f.periodo, rentasCentavos: aCentavos(f.rentas_cobradas), comisionPct: Number(f.comision_pct),
  comisionTipo: f.comision_tipo as DocLiquidacion["comisionTipo"], comisionValor: Number(f.comision_valor), comisionTope: f.comision_tope == null ? null : Number(f.comision_tope),
  comisionCentavos: aCentavos(f.comision), gastosCentavos: aCentavos(f.gastos), saldoAnteriorCentavos: aCentavos(f.saldo_anterior), netoCentavos: aCentavos(f.neto),
  estado: f.estado as DocLiquidacion["estado"], fechaPago: f.fecha_pago, pagadaPor: f.pagada_por,
  montoTransferidoCentavos: f.monto_transferido == null ? null : aCentavos(f.monto_transferido), referenciaPago: f.referencia_pago, creadoEn: f.created_at, actualizadoEn: f.updated_at,
});
