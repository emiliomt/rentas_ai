/**
 * Cálculo de la liquidación mensual a un propietario (base efectivo). Puro y en centavos enteros.
 *
 *   neto = rentas cobradas − comisión − gastos atribuibles + saldo anterior
 *
 * - comisión = comisión% × rentas cobradas, redondeada al centavo (mitad hacia arriba; igual que round() de Postgres).
 * - solo cuentan los gastos marcados «se cobra al propietario».
 * - saldo anterior: si la liquidación previa terminó en negativo (gastos > cobrado), ese saldo se arrastra.
 * La base verifica la identidad del neto con un CHECK; las sumas las verifica marcar_liquidacion_pagada().
 */
import { aCentavos } from "@/lib/money";
import { comisionCentavos, type ModeloComision } from "./comision";

export type EntradaLiquidacion = {
  pagos: { monto: number | string }[];
  gastos: { monto: number | string; cobrar_a_propietario?: boolean }[];
  /** Comisión del propietario, p. ej. 5 o 4.5 (se admiten 2 decimales). */
  comisionPct: number | string;
  /** Modelo comercial del propietario (Fase 6). Si viene, manda sobre `comisionPct`. */
  modelo?: ModeloComision;
  /** Saldo arrastrado de la liquidación previa (≤ 0). */
  saldoAnterior?: number;
};

export type ResultadoLiquidacion = {
  rentasCobradas: number;
  comisionPct: number;
  comision: number;
  gastos: number;
  saldoAnterior: number;
  neto: number;
};

export function calcularLiquidacion(e: EntradaLiquidacion): ResultadoLiquidacion {
  const cobrado = e.pagos.reduce((s, p) => s + aCentavos(p.monto), 0);
  const gastos = e.gastos.filter((g) => g.cobrar_a_propietario !== false).reduce((s, g) => s + aCentavos(g.monto), 0);
  const puntosBase = Math.round(Number(e.comisionPct) * 100); // 4.5 % → 450 (centésimas de punto)
  const comision = e.modelo ? comisionCentavos(e.modelo, cobrado) : Math.round((cobrado * puntosBase) / 10_000);
  const saldoAnterior = e.saldoAnterior ?? 0;
  const neto = cobrado - comision - gastos + aCentavos(saldoAnterior);
  return {
    rentasCobradas: cobrado / 100,
    comisionPct: puntosBase / 100,
    comision: comision / 100,
    gastos: gastos / 100,
    saldoAnterior: aCentavos(saldoAnterior) / 100,
    neto: neto / 100,
  };
}

/** Saldo que pasa a la siguiente liquidación: solo se arrastra un neto negativo. */
export const saldoArrastrado = (previa: { neto: number | string } | null | undefined): number => {
  const n = previa ? aCentavos(previa.neto) : 0;
  return n < 0 ? n / 100 : 0;
};

/** ¿La liquidación calculada ahora difiere de la guardada? (hay movimientos nuevos o cambiaron comisión/saldo) */
export function liquidacionDesactualizada(
  guardada: { rentas_cobradas: number | string; comision_pct: number | string; comision?: number | string; gastos: number | string; saldo_anterior: number | string },
  actual: ResultadoLiquidacion,
): boolean {
  return (
    aCentavos(guardada.rentas_cobradas) !== aCentavos(actual.rentasCobradas) ||
    aCentavos(guardada.gastos) !== aCentavos(actual.gastos) ||
    aCentavos(guardada.saldo_anterior) !== aCentavos(actual.saldoAnterior) ||
    Math.round(Number(guardada.comision_pct) * 100) !== Math.round(actual.comisionPct * 100) ||
    (guardada.comision != null && aCentavos(guardada.comision) !== aCentavos(actual.comision))
  );
}

/** Sin pagos, gastos ni saldo: no vale la pena generar la liquidación. */
export const sinMovimientos = (r: ResultadoLiquidacion): boolean => r.rentasCobradas === 0 && r.gastos === 0 && r.saldoAnterior === 0;

export type GenerarResultado =
  | { ok: true; id: string; gastosPendientes: number }
  | { ok: false; codigo: "no-existe" | "pagada" | "sin-movimientos" | "periodo" | "db" }
  /** Hay un borrador anterior abierto: hay que cerrarlo primero (evita contar dos veces los mismos movimientos). */
  | { ok: false; codigo: "orden"; periodoPendiente: string };

/** Traduce los mensajes de generate_settlement() (P0001) a códigos de la app. */
export function codigoDeGenerar(mensaje: string): GenerarResultado {
  if (mensaje.includes("ya está pagada")) return { ok: false, codigo: "pagada" };
  const orden = /Cierra primero la liquidación pendiente de (\d{4}-\d{2})/.exec(mensaje);
  if (orden) return { ok: false, codigo: "orden", periodoPendiente: orden[1]! };
  if (mensaje.includes("No hay movimientos")) return { ok: false, codigo: "sin-movimientos" };
  if (mensaje.includes("periodo") || mensaje.includes("futuros")) return { ok: false, codigo: "periodo" };
  if (mensaje.includes("no existe")) return { ok: false, codigo: "no-existe" };
  return { ok: false, codigo: "db" };
}
