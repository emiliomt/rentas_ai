import type { SupabaseClient } from "@supabase/supabase-js";
import { errorDeFuncion } from "./cargos-supabase";
import type { Ejecutor } from "./cargos-tipos";
import { aCentavos, deCentavos } from "./transformar";
import type {
  AprobacionGasto, CategoriaGasto, EstadoLiquidacion, Gasto, Liquidacion, RepoGastos, RepoLiquidaciones, TipoComisionLiq, VistaAprobacion,
} from "./liquidacion-tipos";

type Json = Record<string, unknown>;
const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
const m = (x: number | string) => deCentavos(aCentavos(x));

type FilaGasto = {
  id: string; unidad_id: string; concepto: string; categoria: CategoriaGasto; monto: number | string; fecha: string; proveedor: string | null;
  comprobante_path: string | null; cobrar_a_propietario: boolean; liquidacion_id: string | null; aprobacion: AprobacionGasto;
  aprobacion_por: string | null; aprobacion_en: string | null; aprobacion_nota: string | null;
  unidades: { propiedades: { propietario_id: string } | { propietario_id: string }[] | null } | { propiedades: unknown }[] | null;
};
const COLS_G = "id, unidad_id, concepto, categoria, monto, fecha, proveedor, comprobante_path, cobrar_a_propietario, liquidacion_id, aprobacion, aprobacion_por, aprobacion_en, aprobacion_nota, unidades(propiedades(propietario_id))";
const aGasto = (f: FilaGasto): Gasto => {
  const u = uno(f.unidades as { propiedades: { propietario_id: string } | { propietario_id: string }[] | null } | null);
  return {
    id: f.id, unidadId: f.unidad_id, propietarioId: uno(u?.propiedades)?.propietario_id ?? "", concepto: f.concepto, categoria: f.categoria, monto: m(f.monto), fecha: f.fecha,
    proveedor: f.proveedor, comprobantePath: f.comprobante_path, cobrarAPropietario: f.cobrar_a_propietario, liquidacionId: f.liquidacion_id,
    aprobacion: f.aprobacion, aprobacionPor: f.aprobacion_por, aprobacionEn: f.aprobacion_en, aprobacionNota: f.aprobacion_nota,
  };
};
type FilaLiq = {
  id: string; propietario_id: string; periodo: string; rentas_cobradas: number | string; comision_pct: number | string; comision_tipo: TipoComisionLiq;
  comision_valor: number | string; comision_tope: number | string | null; comision: number | string; gastos: number | string; saldo_anterior: number | string;
  neto: number | string; estado: EstadoLiquidacion; fecha_pago: string | null; monto_transferido: number | string | null; referencia_pago: string | null;
};
const COLS_L = "id, propietario_id, periodo, rentas_cobradas, comision_pct, comision_tipo, comision_valor, comision_tope, comision, gastos, saldo_anterior, neto, estado, fecha_pago, monto_transferido, referencia_pago";
const aLiq = (f: FilaLiq): Liquidacion => ({
  id: f.id, propietarioId: f.propietario_id, periodo: f.periodo, rentasCobradas: m(f.rentas_cobradas), comisionPct: Number(f.comision_pct), comisionTipo: f.comision_tipo,
  comisionValor: Number(f.comision_valor), comisionTope: f.comision_tope == null ? null : Number(f.comision_tope), comision: m(f.comision), gastos: m(f.gastos),
  saldoAnterior: m(f.saldo_anterior), neto: m(f.neto), estado: f.estado, fechaPago: f.fecha_pago, montoTransferido: f.monto_transferido == null ? null : m(f.monto_transferido), referenciaPago: f.referencia_pago,
});

export function repositoriosLiquidacionSupabase(sb: SupabaseClient): { gastos: RepoGastos; liquidaciones: RepoLiquidaciones } {
  async function rpc(nombre: string, args: Json): Promise<unknown> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return data;
  }
  const actor = (q: Ejecutor) => q.id;
  const argsGasto = (d: { concepto: string; categoria: CategoriaGasto; monto: number; fecha: string; proveedor?: string | null; cobrar?: boolean; comprobantePath?: string | null }) => ({
    p_concepto: d.concepto, p_categoria: d.categoria, p_monto: d.monto, p_fecha: d.fecha, p_proveedor: d.proveedor ?? null, p_cobrar: d.cobrar ?? true, p_comprobante_path: d.comprobantePath ?? null,
  });

  const gastos: RepoGastos = {
    async listar(_a, filtro) {
      let q = sb.from("gastos").select(COLS_G).order("fecha", { ascending: false });
      if (filtro?.unidadId) q = q.eq("unidad_id", filtro.unidadId);
      if (filtro?.aprobacion) q = q.eq("aprobacion", filtro.aprobacion);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as FilaGasto[]).map(aGasto).sort((x, y) => y.fecha.localeCompare(x.fecha) || x.id.localeCompare(y.id));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("gastos").select(COLS_G).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aGasto(data as unknown as FilaGasto) : null;
    },
    async registrar(q, d, minutos = null) { return (await rpc("register_expense", { p_unidad_id: d.unidadId, ...argsGasto(d), p_actor_id: actor(q), p_minutes: minutos })) as string; },
    async actualizar(q, id, d, minutos = null) { await rpc("update_expense", { p_gasto_id: id, ...argsGasto(d), p_actor_id: actor(q), p_minutes: minutos }); },
    async eliminar(q, id, minutos = null) { await rpc("delete_expense", { p_gasto_id: id, p_actor_id: actor(q), p_minutes: minutos }); },
    async solicitarAprobacion(q, gastoId, dias = 7, minutos = null) { return (await rpc("request_expense_approval", { p_gasto_id: gastoId, p_dias: dias, p_actor_id: actor(q), p_minutes: minutos })) as string; },
    async consultarAprobacion(token): Promise<VistaAprobacion> {
      const j = (await rpc("get_expense_approval", { p_token: token })) as Json;
      const g = j.gasto as Json | undefined;
      return {
        estado: j.estado as VistaAprobacion["estado"], decision: (j.decision as string | null | undefined) ?? null, expiraEn: j.expira_en as string | undefined,
        ...(g ? { gasto: { concepto: g.concepto as string, monto: m(g.monto as number), fecha: g.fecha as string, categoria: g.categoria as CategoriaGasto, proveedor: (g.proveedor as string | null) ?? null, propiedad: g.propiedad as string, unidad: g.unidad as string, propietario: g.propietario as string } } : {}),
      };
    },
    async decidirAprobacion(token, decision, nota = null) { return (await rpc("decide_expense_approval", { p_token: token, p_decision: decision, p_nota: nota })) as "aprobado" | "rechazado"; },
  };

  const liquidaciones: RepoLiquidaciones = {
    async listar(_a, filtro) {
      let q = sb.from("liquidaciones").select(COLS_L).order("periodo", { ascending: false });
      if (filtro?.propietarioId) q = q.eq("propietario_id", filtro.propietarioId);
      if (filtro?.estado) q = q.eq("estado", filtro.estado);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as FilaLiq[]).map(aLiq).sort((x, y) => y.periodo.localeCompare(x.periodo));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("liquidaciones").select(COLS_L).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aLiq(data as unknown as FilaLiq) : null;
    },
    async generar(q, propietarioId, periodo, minutos = null) {
      const j = (await rpc("generate_settlement", { p_propietario_id: propietarioId, p_periodo: periodo, p_actor_id: actor(q), p_minutes: minutos })) as Json;
      return {
        id: j.id as string, creada: Boolean(j.creada), rentasCobradas: m(j.rentas_cobradas as number), comisionPct: Number(j.comision_pct), comisionTipo: j.comision_tipo as TipoComisionLiq,
        comision: m(j.comision as number), gastos: m(j.gastos as number), saldoAnterior: m(j.saldo_anterior as number), neto: m(j.neto as number),
        gastosPendientes: Number(j.gastos_pendientes ?? 0), gastosPendientesMonto: m((j.gastos_pendientes_monto as number) ?? 0),
      };
    },
    async eliminarBorrador(q, id, minutos = null) { await rpc("delete_settlement_draft", { p_liquidacion_id: id, p_actor_id: actor(q), p_minutes: minutos }); },
    async marcarPagada(_q, id, fecha, montoTransferido = null, referencia = null) {
      await rpc("marcar_liquidacion_pagada", { p_id: id, p_fecha: fecha, p_monto_transferido: montoTransferido, p_referencia: referencia });
    },
    async movimientos(_a, { propietarioId, liquidacionId, hasta }) {
      let qp = sb.from("v_pagos_liquidables").select("pago_id, fecha, monto, unidad_id, contrato_id, liquidacion_id").eq("propietario_id", propietarioId);
      let qg = sb.from("v_gastos_liquidables").select("gasto_id, fecha, concepto, categoria, monto, proveedor, comprobante_path, cobrar_a_propietario, liquidacion_id, unidad_id, aprobacion").eq("propietario_id", propietarioId);
      if (liquidacionId == null) { qp = qp.is("liquidacion_id", null); qg = qg.is("liquidacion_id", null); } else { qp = qp.eq("liquidacion_id", liquidacionId); qg = qg.eq("liquidacion_id", liquidacionId); }
      if (hasta) { qp = qp.lt("fecha", hasta); qg = qg.lt("fecha", hasta); }
      const [rp, rg] = await Promise.all([qp, qg]);
      if (rp.error) throw errorDeFuncion(rp.error);
      if (rg.error) throw errorDeFuncion(rg.error);
      return {
        pagos: ((rp.data ?? []) as Json[]).map((f) => ({ pagoId: f.pago_id as string, fecha: f.fecha as string, monto: m(f.monto as number), unidadId: f.unidad_id as string, contratoId: f.contrato_id as string, liquidacionId: (f.liquidacion_id as string | null) ?? null }))
          .sort((x, y) => x.fecha.localeCompare(y.fecha)),
        gastos: ((rg.data ?? []) as Json[]).map((f): Gasto => ({
          id: f.gasto_id as string, unidadId: f.unidad_id as string, propietarioId, concepto: f.concepto as string, categoria: f.categoria as CategoriaGasto, monto: m(f.monto as number), fecha: f.fecha as string,
          proveedor: (f.proveedor as string | null) ?? null, comprobantePath: (f.comprobante_path as string | null) ?? null, cobrarAPropietario: Boolean(f.cobrar_a_propietario),
          liquidacionId: (f.liquidacion_id as string | null) ?? null, aprobacion: f.aprobacion as AprobacionGasto, aprobacionPor: null, aprobacionEn: null, aprobacionNota: null,
        })).sort((x, y) => x.fecha.localeCompare(y.fecha)),
      };
    },
  };
  return { gastos, liquidaciones };
}
