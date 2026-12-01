/** Lógica de cobranza y dashboard. Pura: recibe filas ya leídas, calcula en centavos. */
import { diasEntre, sumarDias } from "@/lib/dates";
import { aCentavos } from "@/lib/money";

export type EstadoCargo = "pendiente" | "pagado" | "parcial" | "vencido";

export type CargoBase = {
  id: string;
  monto: number | string;
  vence: string;
  estado: EstadoCargo;
  pagos: { monto: number | string }[];
};

export const pagadoCentavos = (c: Pick<CargoBase, "pagos">): number =>
  c.pagos.reduce((s, p) => s + aCentavos(p.monto), 0);

export const saldoCentavos = (c: Pick<CargoBase, "monto" | "pagos">): number =>
  Math.max(0, aCentavos(c.monto) - pagadoCentavos(c));

/** Días transcurridos desde el vencimiento (0 si aún no vence). */
export const diasAtraso = (vence: string, hoy: string): number => Math.max(0, diasEntre(vence, hoy));

export type ResumenMes = {
  esperado: number;
  cobrado: number;
  porCobrar: number;
  /** 0–100, entero. */
  avance: number;
  porEstado: Record<EstadoCargo, number>;
};

/** Esperado vs cobrado de un conjunto de cargos (normalmente, los de un periodo). Montos en centavos. */
export function resumenMes(cargos: CargoBase[]): ResumenMes {
  const porEstado: Record<EstadoCargo, number> = { pendiente: 0, pagado: 0, parcial: 0, vencido: 0 };
  let esperado = 0;
  let cobrado = 0;
  for (const c of cargos) {
    esperado += aCentavos(c.monto);
    cobrado += Math.min(pagadoCentavos(c), aCentavos(c.monto));
    porEstado[c.estado]++;
  }
  return {
    esperado, cobrado, porCobrar: esperado - cobrado, porEstado,
    avance: esperado === 0 ? 0 : Math.round((cobrado / esperado) * 100),
  };
}

export type Moroso<T> = { contratoId: string; saldo: number; dias: number; cargos: T[] };

/**
 * Agrupa por contrato los cargos vencidos con saldo. `dias` = atraso del más antiguo.
 * Orden: más días primero; a igualdad, mayor saldo.
 */
export function morosos<T extends CargoBase & { contratoId: string }>(cargos: T[], hoy: string): Moroso<T>[] {
  const mapa = new Map<string, Moroso<T>>();
  for (const c of cargos) {
    const saldo = saldoCentavos(c);
    if (c.estado !== "vencido" || saldo <= 0) continue;
    const dias = diasAtraso(c.vence, hoy);
    const previo = mapa.get(c.contratoId);
    if (previo) {
      previo.saldo += saldo;
      previo.dias = Math.max(previo.dias, dias);
      previo.cargos.push(c);
    } else {
      mapa.set(c.contratoId, { contratoId: c.contratoId, saldo, dias, cargos: [c] });
    }
  }
  return [...mapa.values()].sort((a, b) => b.dias - a.dias || b.saldo - a.saldo);
}

/** Contratos activos cuya fecha de fin cae entre hoy y hoy + `dias` (incluye hoy y el último día). */
export function porVencer<T extends { estado: string; fecha_fin: string }>(contratos: T[], hoy: string, dias = 60): T[] {
  const limite = sumarDias(hoy, dias);
  return contratos
    .filter((c) => c.estado === "activo" && c.fecha_fin >= hoy && c.fecha_fin <= limite)
    .sort((a, b) => a.fecha_fin.localeCompare(b.fecha_fin));
}
