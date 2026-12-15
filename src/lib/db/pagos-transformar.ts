import { aCentavos } from "./transformar.ts";

export type FilaPago = {
  id: string; cargo_id: string; monto: number | string; fecha: string; metodo: string; comprobante_path: string | null;
  registrado_por: string | null; liquidacion_id: string | null; referencia: string | null; origen: string; created_at: string;
};
export type FilaPendiente = {
  id: string; tipo: string; estado: string; contrato_id: string | null; cargo_id: string | null; clabe: string | null; monto: number | string; fecha: string;
  metodo: string; referencia: string | null; comprobante_path: string | null; nota: string | null; motivo: string | null; pago_id: string | null;
  creado_por: string; resuelto_por: string | null; resuelto_en: string | null; created_at: string;
};
export type FilaEvento = { referencia: string; clabe: string; monto: number | string; resultado: Record<string, unknown> | null; payload: Record<string, unknown>; created_at: string };

/** Contexto que Postgres obtiene por joins y Mongo desnormaliza. */
export type ContextoCargo = { contratoId: string; unidadId: string; propietarioId: string };

export const docDePagoFila = (f: FilaPago, k: ContextoCargo) => ({
  _id: f.id, cargoId: f.cargo_id, contratoId: k.contratoId, unidadId: k.unidadId, propietarioId: k.propietarioId,
  montoCentavos: aCentavos(f.monto), fecha: f.fecha, metodo: f.metodo, comprobantePath: f.comprobante_path,
  registradoPor: f.registrado_por, liquidacionId: f.liquidacion_id, referencia: f.referencia, origen: f.origen, creadoEn: f.created_at,
});
export const docDePendienteFila = (f: FilaPendiente) => ({
  _id: f.id, tipo: f.tipo, estado: f.estado, contratoId: f.contrato_id, cargoId: f.cargo_id, clabe: f.clabe, montoCentavos: aCentavos(f.monto),
  fecha: f.fecha, metodo: f.metodo, referencia: f.referencia, comprobantePath: f.comprobante_path, nota: f.nota, motivo: f.motivo,
  pagoId: f.pago_id, creadoPor: f.creado_por, resueltoPor: f.resuelto_por, resueltoEn: f.resuelto_en, creadoEn: f.created_at,
});
/** `_id` = referencia: la unicidad del id es la idempotencia del webhook. El resultado se convierte a camelCase como lo guarda la versión Mongo. */
export const docDeEventoFila = (f: FilaEvento) => ({
  _id: f.referencia, clabe: f.clabe, montoCentavos: aCentavos(f.monto), resultado: f.resultado ? resultadoACamel(f.resultado) : null, payload: f.payload, creadoEn: f.created_at,
});
function resultadoACamel(r: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  if ("resultado" in r) o.resultado = r.resultado;
  o.pagos = (r.pagos as string[] | undefined) ?? (r.pago_id ? [r.pago_id] : []);
  o.aplicado = Number(r.aplicado ?? 0); o.excedente = Number(r.excedente ?? 0); o.pendienteId = (r.pendiente_id as string | null | undefined) ?? null;
  return o;
}
