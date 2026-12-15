/**
 * Modelo comercial de un propietario (Fase 6). Espejo en TypeScript de `calcular_comision` (SQL, que es la fuente de
 * verdad cuando se genera la liquidación); sirve para recalcular el borrador en pantalla y para las etiquetas.
 *
 *   porcentaje           comisión = valor % × rentas cobradas
 *   porcentaje_con_tope  igual, pero nunca más que `tope` (MXN por liquidación)
 *   fija                 comisión = valor (MXN) por liquidación con rentas cobradas (si no se cobró nada, 0)
 *
 * `comision_colocacion` solo se guarda y se muestra: todavía no se cobra en ninguna liquidación.
 */
import { formatMXN } from "@/lib/money";

export const TIPOS_COMISION = ["porcentaje", "porcentaje_con_tope", "fija"] as const;
export type TipoComision = (typeof TIPOS_COMISION)[number];

export const ETIQUETA_TIPO_COMISION: Record<TipoComision, string> = {
  porcentaje: "Porcentaje de la renta cobrada",
  porcentaje_con_tope: "Porcentaje con tope",
  fija: "Cuota fija por liquidación",
};

export type ModeloComision = { tipo: TipoComision; valor: number; tope?: number | null };

/** Comisión en centavos a partir de lo cobrado en centavos (redondeo de mitad hacia arriba, como round() de Postgres). */
export function comisionCentavos(m: ModeloComision, cobradoCentavos: number): number {
  const valorPuntos = Math.round(m.valor * 100); // 4.5 % → 450 (centésimas de punto) · 450 MXN → 45000 centavos
  if (m.tipo === "fija") return cobradoCentavos > 0 ? valorPuntos : 0;
  const porcentaje = Math.round((cobradoCentavos * valorPuntos) / 10_000);
  if (m.tipo === "porcentaje_con_tope") return Math.min(porcentaje, Math.round(Number(m.tope ?? 0) * 100));
  return porcentaje;
}

const num = (n: number) => String(Number(n));

/** «5 %», «5 % (tope $800.00)» o «$450.00 fija». */
export function etiquetaComision(m: { tipo?: string | null; valor: number | string; tope?: number | string | null }): string {
  const valor = Number(m.valor);
  if (m.tipo === "fija") return `${formatMXN(valor)} fija`;
  if (m.tipo === "porcentaje_con_tope" && m.tope != null) return `${num(valor)} % (tope ${formatMXN(Number(m.tope))})`;
  return `${num(valor)} %`;
}

/** Etiqueta del modelo con el que se calculó una liquidación (foto guardada; las anteriores a la Fase 6 caen a su %). */
export const etiquetaDeLiquidacion = (l: { comision_pct: number | string; comision_tipo?: string | null; comision_valor?: number | string | null; comision_tope?: number | string | null }): string =>
  etiquetaComision({ tipo: l.comision_tipo, valor: l.comision_valor ?? l.comision_pct, tope: l.comision_tope });

export const modeloDeFila = (f: { tipo_comision?: string | null; comision_valor?: number | string | null; comision_pct?: number | string; comision_tope?: number | string | null }): ModeloComision => ({
  tipo: (TIPOS_COMISION as readonly string[]).includes(f.tipo_comision ?? "") ? (f.tipo_comision as TipoComision) : "porcentaje",
  valor: Number(f.comision_valor ?? f.comision_pct ?? 0),
  tope: f.comision_tope == null ? null : Number(f.comision_tope),
});
