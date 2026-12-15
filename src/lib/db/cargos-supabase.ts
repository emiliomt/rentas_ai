import type { SupabaseClient } from "@supabase/supabase-js";
import { ErrorNegocio } from "./cluster-tipos";
import { aCentavos, deCentavos } from "./transformar";
import type { CargoConSaldo, EstadoCargo, Ejecutor, RepoCargos, ResultadoGeneracion } from "./cargos-tipos";

type Fila = {
  id: string; contrato_id: string; periodo: string; monto: number | string; vence: string; estado: EstadoCargo; recordatorios_enviados: number;
  pagos: { monto: number | string }[] | null;
  contratos: { unidad_id: string; unidades: { propiedades: { propietario_id: string } | { propietario_id: string }[] | null } | null } | { unidad_id: string; unidades: unknown }[] | null;
};
const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);

const COLS = "id, contrato_id, periodo, monto, vence, estado, recordatorios_enviados, pagos(monto), contratos(unidad_id, unidades(propiedades(propietario_id)))";

/** Mensajes de las funciones SQL → mismos códigos que la versión Mongo. */
export function errorDeFuncion(e: { code?: string; message: string }): Error {
  if (e.code === "42501") return /Solo una persona/.test(e.message) ? new ErrorNegocio("solo_humano", e.message) : new ErrorNegocio("sin_permiso", "No tienes permiso para esta operación.");
  if (e.code === "23514" || e.code === "check_violation") {
    if (/excede el saldo/.test(e.message)) return new ErrorNegocio("excede_saldo", e.message);
    if (/liquidación pagada|Una liquidación pagada/.test(e.message)) return new ErrorNegocio("congelado", e.message);
    if (/Cierra primero la liquidación/.test(e.message)) return new ErrorNegocio("liquidacion_previa_abierta", e.message);
    if (/desactualizada/.test(e.message)) return new ErrorNegocio("desactualizada", e.message);
    if (/no coincide con el neto/.test(e.message)) return new ErrorNegocio("monto_no_coincide", e.message);
    if (/ya está pagada|Solo se pueden eliminar liquidaciones en borrador|no existe/.test(e.message)) return new ErrorNegocio(/no existe/.test(e.message) ? "no_encontrado" : "congelado", e.message);
    return new ErrorNegocio("datos_invalidos", e.message);
  }
  if (e.code === "P0001") {
    const m = e.message;
    if (/primer día del mes|meses futuros/.test(m)) return new ErrorNegocio("periodo_invalido", m);
    if (/Cierra primero la liquidación/.test(m)) return new ErrorNegocio("liquidacion_previa_abierta", m);
    if (/desactualizada/.test(m)) return new ErrorNegocio("desactualizada", m);
    if (/no coincide con el neto/.test(m)) return new ErrorNegocio("monto_no_coincide", m);
    if (/No hay movimientos que liquidar/.test(m)) return new ErrorNegocio("sin_movimientos", m);
    if (/enlace (no es válido|ya se usó|venció)/i.test(m)) return new ErrorNegocio("enlace_invalido", m);
    if (/ya está pagada|Solo se pueden eliminar liquidaciones en borrador/.test(m)) return new ErrorNegocio("congelado", m);
    if (/no existe/.test(m)) return new ErrorNegocio("no_encontrado", m);
    if (/Ya se pagó más/.test(m)) return new ErrorNegocio("monto_menor_pagado", m);
    if (/ya tiene pagos|tiene comprobantes/.test(m)) return new ErrorNegocio("dependientes", m);
    if (/ya fue resuelto/.test(m)) return new ErrorNegocio("ya_resuelto", m);
    if (/excede el saldo/.test(m)) return new ErrorNegocio("excede_saldo", m);
    return new ErrorNegocio("datos_invalidos", m);
  }
  return new Error(e.message);
}

function aCargo(f: Fila): CargoConSaldo {
  const k = uno(f.contratos as { unidad_id: string; unidades: { propiedades: { propietario_id: string } | { propietario_id: string }[] | null } | null } | null);
  const pagadoC = (f.pagos ?? []).reduce((s, p) => s + aCentavos(p.monto), 0);
  return {
    id: f.id, contratoId: f.contrato_id, unidadId: k?.unidad_id ?? "", propietarioId: uno(k?.unidades?.propiedades)?.propietario_id ?? "",
    periodo: f.periodo, monto: Number(f.monto), vence: f.vence, estado: f.estado, recordatoriosEnviados: f.recordatorios_enviados,
    pagado: deCentavos(pagadoC),
  };
}

/** Actual: lecturas bajo RLS; todas las escrituras por las funciones SQL (generate_charges, update_charge, delete_charge). */
export function repositorioCargosSupabase(sb: SupabaseClient): RepoCargos {
  const actorId = (q: Ejecutor) => q.id ?? (q.tipo === "cron" ? "cron" : null);
  return {
    async listar(_a, filtro) {
      let q = sb.from("cargos").select(COLS).order("vence");
      if (filtro?.periodo) q = q.eq("periodo", filtro.periodo);
      if (filtro?.contratoId) q = q.eq("contrato_id", filtro.contratoId);
      if (filtro?.estado) q = q.eq("estado", filtro.estado);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as Fila[]).map(aCargo).sort((x, y) => x.vence.localeCompare(y.vence) || x.id.localeCompare(y.id));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("cargos").select(COLS).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aCargo(data as unknown as Fila) : null;
    },
    async generar(quien, periodo, minutos = null): Promise<ResultadoGeneracion> {
      const { data, error } = await sb.rpc("generate_charges", { p_periodo: periodo, p_actor_id: actorId(quien), p_minutes: minutos });
      if (error) throw errorDeFuncion(error);
      const r = data as { periodo: string; creados: number; ya_existian: number; omitidos: number };
      return { periodo: r.periodo, creados: r.creados, yaExistian: r.ya_existian, omitidos: r.omitidos };
    },
    async actualizar(quien, id, { monto, vence }, minutos = null) {
      const { error } = await sb.rpc("update_charge", { p_cargo_id: id, p_monto: monto, p_vence: vence, p_actor_id: actorId(quien), p_minutes: minutos });
      if (error) throw errorDeFuncion(error);
    },
    async eliminar(quien, id, minutos = null) {
      const { error } = await sb.rpc("delete_charge", { p_cargo_id: id, p_actor_id: actorId(quien), p_minutes: minutos });
      if (error) throw errorDeFuncion(error);
    },
    async actualizarEstados() {
      const { data, error } = await sb.rpc("actualizar_estados_cargos");
      if (error) throw errorDeFuncion(error);
      return Number(data ?? 0);
    },
  };
}
