import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calcularLiquidacion, liquidacionDesactualizada, saldoArrastrado, sinMovimientos, type ResultadoLiquidacion } from "@/domain/liquidacion";
import { hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";

export type LiquidacionFila = {
  id: string; propietario_id: string; periodo: string; rentas_cobradas: number; comision_pct: number; comision: number;
  gastos: number; saldo_anterior: number; neto: number; estado: "borrador" | "pagada"; fecha_pago: string | null;
};
export type PagoLinea = { pago_id: string; fecha: string; monto: number; metodo: string; propiedad: string; unidad: string; periodo_cargo: string };
export type GastoLinea = { gasto_id: string; fecha: string; concepto: string; categoria: string; monto: number; proveedor: string | null; propiedad: string; unidad: string };
export type PropietarioFila = { id: string; nombre: string; rfc: string | null; clabe: string | null; comision_pct: number };

/** Fin (exclusivo) del periodo: primer día del mes siguiente. */
export const finPeriodo = (periodo: string) => sumarMeses(periodo, 1);

/** Valida un "YYYY-MM": mes real y no posterior al mes actual (en Monterrey). */
export function periodoValido(valor: string | undefined | null): string | null {
  const mes = mesDeParametro(valor ?? undefined);
  return mes && mes <= primerDiaMes(hoyMx()) ? mes : null;
}

/**
 * Movimientos de una liquidación.
 *  - pagada: los estampados con su id (inmutables).
 *  - borrador / nueva: todo lo cobrable sin liquidar con fecha anterior al fin del periodo.
 */
export async function cargarMovimientos(
  supabase: SupabaseClient, o: { propietarioId: string; periodo: string; liquidacion?: Pick<LiquidacionFila, "id" | "estado"> | null },
): Promise<{ pagos: PagoLinea[]; gastos: GastoLinea[]; error: boolean }> {
  const cerrada = o.liquidacion?.estado === "pagada";
  let qp = supabase.from("v_pagos_liquidables")
    .select("pago_id, fecha, monto, metodo, propiedad, unidad, periodo_cargo").eq("propietario_id", o.propietarioId).order("fecha");
  let qg = supabase.from("v_gastos_liquidables")
    .select("gasto_id, fecha, concepto, categoria, monto, proveedor, propiedad, unidad").eq("propietario_id", o.propietarioId).eq("cobrar_a_propietario", true).order("fecha");
  if (cerrada) {
    qp = qp.eq("liquidacion_id", o.liquidacion!.id);
    qg = qg.eq("liquidacion_id", o.liquidacion!.id);
  } else {
    qp = qp.is("liquidacion_id", null).lt("fecha", finPeriodo(o.periodo));
    qg = qg.is("liquidacion_id", null).lt("fecha", finPeriodo(o.periodo));
  }
  const [p, g] = await Promise.all([qp, qg]);
  return { pagos: (p.data ?? []) as unknown as PagoLinea[], gastos: (g.data ?? []) as unknown as GastoLinea[], error: !!(p.error || g.error) };
}

/** Saldo negativo de la liquidación inmediatamente anterior del propietario (0 si no hay). */
export async function cargarSaldoAnterior(supabase: SupabaseClient, propietarioId: string, periodo: string): Promise<number> {
  const { data } = await supabase.from("liquidaciones").select("neto").eq("propietario_id", propietarioId).lt("periodo", periodo)
    .order("periodo", { ascending: false }).limit(1).maybeSingle();
  return saldoArrastrado(data as { neto: number } | null);
}

export async function calcularActual(supabase: SupabaseClient, p: { propietarioId: string; periodo: string; comisionPct: number; liquidacion?: LiquidacionFila | null }) {
  const [mov, saldoAnterior] = await Promise.all([
    cargarMovimientos(supabase, { propietarioId: p.propietarioId, periodo: p.periodo, liquidacion: p.liquidacion }),
    cargarSaldoAnterior(supabase, p.propietarioId, p.periodo),
  ]);
  const resultado = calcularLiquidacion({ pagos: mov.pagos, gastos: mov.gastos, comisionPct: p.comisionPct, saldoAnterior });
  return { ...mov, resultado };
}

export type GenerarResultado =
  | { ok: true; id: string }
  | { ok: false; codigo: "no-existe" | "pagada" | "sin-movimientos" | "periodo" | "db" }
  /** Hay un borrador anterior abierto: hay que cerrarlo primero (evita contar dos veces los mismos movimientos). */
  | { ok: false; codigo: "orden"; periodoPendiente: string };

/** Calcula y guarda (crea o actualiza) el borrador de un propietario/periodo. */
export async function generarBorrador(supabase: SupabaseClient, propietarioId: string, periodoParam: string): Promise<GenerarResultado> {
  const periodo = periodoValido(periodoParam);
  if (!periodo) return { ok: false, codigo: "periodo" };
  const { data: prop } = await supabase.from("propietarios").select("id, comision_pct").eq("id", propietarioId).maybeSingle();
  if (!prop) return { ok: false, codigo: "no-existe" };
  const { data: existente } = await supabase.from("liquidaciones").select("*").eq("propietario_id", propietarioId).eq("periodo", periodo).maybeSingle();
  if (existente?.estado === "pagada") return { ok: false, codigo: "pagada" };

  // Cada liquidación barre lo que aún no se liquidó: con un borrador anterior abierto, ambas incluirían lo mismo
  // y el saldo arrastrado saldría mal. Se cierra en orden.
  const { data: abierto } = await supabase.from("liquidaciones").select("periodo").eq("propietario_id", propietarioId)
    .eq("estado", "borrador").lt("periodo", periodo).order("periodo").limit(1).maybeSingle();
  if (abierto) return { ok: false, codigo: "orden", periodoPendiente: (abierto.periodo as string).slice(0, 7) };

  const { resultado: r, error } = await calcularActual(supabase, { propietarioId, periodo, comisionPct: Number(prop.comision_pct) });
  if (error) return { ok: false, codigo: "db" };
  if (sinMovimientos(r) && !existente) return { ok: false, codigo: "sin-movimientos" };

  const fila = {
    rentas_cobradas: r.rentasCobradas, comision_pct: r.comisionPct, comision: r.comision, gastos: r.gastos,
    saldo_anterior: r.saldoAnterior, neto: r.neto,
  };
  if (existente) {
    const { error: e } = await supabase.from("liquidaciones").update(fila).eq("id", existente.id).eq("estado", "borrador");
    return e ? { ok: false, codigo: "db" } : { ok: true, id: existente.id as string };
  }
  const { data, error: e } = await supabase.from("liquidaciones")
    .insert({ propietario_id: propietarioId, periodo, ...fila, estado: "borrador" }).select("id").single();
  return e || !data ? { ok: false, codigo: "db" } : { ok: true, id: data.id as string };
}

export type EstadoCuenta = {
  liquidacion: LiquidacionFila;
  propietario: PropietarioFila;
  pagos: PagoLinea[];
  gastos: GastoLinea[];
  /** Solo borradores: cálculo con los movimientos de hoy. */
  actual: ResultadoLiquidacion | null;
  desactualizada: boolean;
};

/** Todo lo necesario para mostrar o imprimir una liquidación. null si no existe o el rol no la puede ver (RLS). */
export async function cargarEstadoCuenta(supabase: SupabaseClient, id: string): Promise<EstadoCuenta | null> {
  const { data: liq } = await supabase.from("liquidaciones").select("*").eq("id", id).maybeSingle();
  if (!liq) return null;
  const liquidacion = liq as unknown as LiquidacionFila;
  const { data: prop } = await supabase.from("propietarios").select("id, nombre, rfc, clabe, comision_pct").eq("id", liquidacion.propietario_id).maybeSingle();
  if (!prop) return null;
  const propietario = prop as unknown as PropietarioFila;

  const borrador = liquidacion.estado === "borrador";
  const calc = await calcularActual(supabase, {
    propietarioId: propietario.id, periodo: liquidacion.periodo, comisionPct: Number(propietario.comision_pct), liquidacion,
  });
  return {
    liquidacion, propietario, pagos: calc.pagos, gastos: calc.gastos,
    actual: borrador ? calc.resultado : null,
    desactualizada: borrador ? liquidacionDesactualizada(liquidacion, calc.resultado) : false,
  };
}
