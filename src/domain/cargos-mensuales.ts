/**
 * Qué cargos de renta toca generar para un periodo. Puro: recibe contratos y los cargos que ya existen.
 *
 * Regla: se genera el cargo de un contrato activo si su fecha de vencimiento del periodo
 * (día de pago del mes) cae dentro de la vigencia del contrato: fecha_inicio ≤ vence ≤ fecha_fin.
 *   · Sin prorrateo: la renta es siempre mensual completa.
 *   · Un contrato que inicia después del día de pago de ese mes no genera cargo ese mes
 *     (la primera renta suele cobrarse a la firma, junto con el depósito).
 *   · Idempotente: lo que ya existe (contrato + periodo) no se vuelve a crear.
 */
import { sumarDias } from "@/lib/dates";

export type ContratoParaCargo = {
  id: string;
  estado: string;
  renta_mensual: number | string;
  dia_pago: number;
  fecha_inicio: string;
  fecha_fin: string;
};

export type CargoNuevo = { contrato_id: string; periodo: string; monto: number; vence: string };
export type Omitido = { contratoId: string; motivo: "no-activo" | "vence-antes-del-inicio" | "vence-despues-del-fin" | "ya-existia" };

/** Fecha de vencimiento del cargo de un periodo (día 1 del mes + día de pago − 1). */
export const venceDelPeriodo = (periodo: string, diaPago: number): string => sumarDias(periodo, diaPago - 1);

export function planearCargos(
  contratos: ContratoParaCargo[],
  periodo: string,
  existentes: ReadonlySet<string>, // ids de contrato que ya tienen cargo en este periodo
): { nuevos: CargoNuevo[]; omitidos: Omitido[] } {
  const nuevos: CargoNuevo[] = [];
  const omitidos: Omitido[] = [];
  const vistos = new Set<string>();
  for (const c of contratos) {
    if (vistos.has(c.id)) continue; // un contrato duplicado en la entrada no genera dos cargos
    vistos.add(c.id);
    if (c.estado !== "activo") { omitidos.push({ contratoId: c.id, motivo: "no-activo" }); continue; }
    if (existentes.has(c.id)) { omitidos.push({ contratoId: c.id, motivo: "ya-existia" }); continue; }
    const vence = venceDelPeriodo(periodo, c.dia_pago);
    if (vence < c.fecha_inicio) { omitidos.push({ contratoId: c.id, motivo: "vence-antes-del-inicio" }); continue; }
    if (vence > c.fecha_fin) { omitidos.push({ contratoId: c.id, motivo: "vence-despues-del-fin" }); continue; }
    nuevos.push({ contrato_id: c.id, periodo, monto: Math.round(Number(c.renta_mensual) * 100) / 100, vence });
  }
  return { nuevos, omitidos };
}
