import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type ModeloComision, modeloDeFila } from "@/domain/comision";
import { calcularLiquidacion, codigoDeGenerar, liquidacionDesactualizada, saldoArrastrado, type GenerarResultado, type ResultadoLiquidacion } from "@/domain/liquidacion";

export type { GenerarResultado };
import { hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";

export type LiquidacionFila = {
  id: string; propietario_id: string; periodo: string; rentas_cobradas: number; comision_pct: number; comision: number;
  /** Foto del modelo con el que se calculó (Fase 6; vacío en liquidaciones anteriores). */
  comision_tipo?: string; comision_valor?: number | null; comision_tope?: number | null;
  gastos: number; saldo_anterior: number; neto: number; estado: "borrador" | "pagada"; fecha_pago: string | null;
  /** Datos del depósito (null en las liquidaciones pagadas antes de la Fase 3). */
  monto_transferido?: number | null; referencia_pago?: string | null;
};
export type PagoLinea = { pago_id: string; fecha: string; monto: number; metodo: string; propiedad: string; unidad: string; periodo_cargo: string };
export type GastoLinea = { gasto_id: string; fecha: string; concepto: string; categoria: string; monto: number; proveedor: string | null; propiedad: string; unidad: string };
export type PropietarioFila = { id: string; nombre: string; rfc: string | null; clabe: string | null; comision_pct: number; tipo_comision?: string; comision_valor?: number | null; comision_tope?: number | null; comision_colocacion?: number | null };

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
    // los gastos pendientes de aprobación del propietario (o rechazados) no se le cobran
    qg = qg.is("liquidacion_id", null).lt("fecha", finPeriodo(o.periodo)).in("aprobacion", ["no_requerida", "aprobado"]);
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

export async function calcularActual(supabase: SupabaseClient, p: { propietarioId: string; periodo: string; comisionPct: number; modelo?: ModeloComision; liquidacion?: LiquidacionFila | null }) {
  const [mov, saldoAnterior] = await Promise.all([
    cargarMovimientos(supabase, { propietarioId: p.propietarioId, periodo: p.periodo, liquidacion: p.liquidacion }),
    cargarSaldoAnterior(supabase, p.propietarioId, p.periodo),
  ]);
  const resultado = calcularLiquidacion({ pagos: mov.pagos, gastos: mov.gastos, comisionPct: p.comisionPct, modelo: p.modelo, saldoAnterior });
  return { ...mov, resultado };
}

/** Crea o actualiza el borrador de un propietario/periodo: el cálculo vive en Postgres (generate_settlement). */
export async function generarBorrador(supabase: SupabaseClient, propietarioId: string, periodoParam: string): Promise<GenerarResultado> {
  const periodo = periodoValido(periodoParam);
  if (!periodo) return { ok: false, codigo: "periodo" };
  const { data, error } = await supabase.rpc("generate_settlement", { p_propietario_id: propietarioId, p_periodo: periodo });
  if (error) {
    const r = error.code === "P0001" ? codigoDeGenerar(error.message) : ({ ok: false, codigo: "db" } as const);
    if (!r.ok && r.codigo === "db") console.error("[liquidaciones] generate_settlement falló", error.code, error.message);
    return r;
  }
  const d = data as { id?: string; gastos_pendientes?: number } | null;
  return d?.id ? { ok: true, id: d.id, gastosPendientes: Number(d.gastos_pendientes ?? 0) } : { ok: false, codigo: "db" };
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
  const { data: prop } = await supabase.from("propietarios").select("id, nombre, rfc, clabe, comision_pct, tipo_comision, comision_valor, comision_tope, comision_colocacion").eq("id", liquidacion.propietario_id).maybeSingle();
  if (!prop) return null;
  const propietario = prop as unknown as PropietarioFila;

  const borrador = liquidacion.estado === "borrador";
  const calc = await calcularActual(supabase, {
    propietarioId: propietario.id, periodo: liquidacion.periodo, comisionPct: Number(propietario.comision_pct), modelo: modeloDeFila(propietario), liquidacion,
  });
  return {
    liquidacion, propietario, pagos: calc.pagos, gastos: calc.gastos,
    actual: borrador ? calc.resultado : null,
    desactualizada: borrador ? liquidacionDesactualizada(liquidacion, calc.resultado) : false,
  };
}
