import type { SupabaseClient } from "@supabase/supabase-js";
import { aCentavos, deCentavos } from "./transformar";
import { errorDeFuncion } from "./cargos-supabase";
import type { Ejecutor } from "./cargos-tipos";
import type { MetodoPago, OrigenPago, Pago, PagoPendiente, RepoPagos, ResultadoConciliacion } from "./pagos-tipos";

const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
type Anidado = { [k: string]: unknown };
type Fila = {
  id: string; cargo_id: string; monto: number | string; fecha: string; metodo: MetodoPago; comprobante_path: string | null;
  liquidacion_id: string | null; referencia: string | null; origen: OrigenPago; cargos: unknown;
};
const COLS = "id, cargo_id, monto, fecha, metodo, comprobante_path, liquidacion_id, referencia, origen, cargos(contrato_id, contratos(unidad_id, unidades(propiedades(propietario_id))))";
/** Sigue una ruta de embebidos de PostgREST (que pueden venir como objeto o arreglo). */
const ruta = (x: unknown, ...claves: string[]): unknown => claves.reduce<unknown>((o, k) => (o == null ? null : (uno(o as Anidado | Anidado[]) as Anidado | null)?.[k]), x);
const aPago = (f: Fila): Pago => ({
  id: f.id, cargoId: f.cargo_id,
  contratoId: (ruta(f.cargos, "contrato_id") as string | null) ?? "",
  unidadId: (ruta(f.cargos, "contratos", "unidad_id") as string | null) ?? "",
  propietarioId: (ruta(f.cargos, "contratos", "unidades", "propiedades", "propietario_id") as string | null) ?? "",
  monto: deCentavos(aCentavos(f.monto)), fecha: f.fecha, metodo: f.metodo, comprobantePath: f.comprobante_path,
  liquidacionId: f.liquidacion_id, referencia: f.referencia, origen: f.origen,
});
type Json = Record<string, unknown>;
const aResultado = (j: Json): ResultadoConciliacion => ({
  resultado: j.resultado as ResultadoConciliacion["resultado"],
  pagos: (j.pagos as string[] | undefined) ?? (j.pago_id ? [j.pago_id as string] : []),
  aplicado: Number(j.aplicado ?? 0), excedente: Number(j.excedente ?? 0), pendienteId: (j.pendiente_id as string | null | undefined) ?? null,
  ...(j.duplicado ? { duplicado: true } : {}),
});
type FilaPend = {
  id: string; tipo: PagoPendiente["tipo"]; estado: PagoPendiente["estado"]; contrato_id: string | null; cargo_id: string | null; clabe: string | null;
  monto: number | string; fecha: string; metodo: MetodoPago; referencia: string | null; comprobante_path: string | null; nota: string | null;
  motivo: string | null; pago_id: string | null; creado_por: string; resuelto_por: string | null;
};

/** Actual: lecturas bajo RLS; toda escritura por las funciones SQL (con triggers de saldo, estado y congelamiento). */
export function repositorioPagosSupabase(sb: SupabaseClient): RepoPagos {
  const actorId = (q: Ejecutor) => q.id;
  async function rpc(nombre: string, args: Json): Promise<unknown> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return data;
  }
  return {
    async listar(_a, filtro) {
      let q = sb.from("pagos").select(COLS).order("fecha", { ascending: false });
      if (filtro?.cargoId) q = q.eq("cargo_id", filtro.cargoId);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      let r = ((data ?? []) as unknown as Fila[]).map(aPago);
      if (filtro?.contratoId) r = r.filter((x) => x.contratoId === filtro.contratoId);
      return r.sort((x, y) => y.fecha.localeCompare(x.fecha) || x.id.localeCompare(y.id));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("pagos").select(COLS).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aPago(data as unknown as Fila) : null;
    },
    async registrar(q, d, minutos = null) {
      return (await rpc("register_payment", { p_cargo_id: d.cargoId, p_monto: d.monto, p_fecha: d.fecha, p_metodo: d.metodo, p_comprobante_path: d.comprobantePath ?? null, p_actor_id: actorId(q), p_minutes: minutos })) as string;
    },
    async eliminar(q, id, minutos = null) { await rpc("delete_payment", { p_pago_id: id, p_actor_id: actorId(q), p_minutes: minutos }); },
    async marcarCargoPagado(q, d, minutos = null) {
      const j = (await rpc("mark_charge_paid", { p_cargo_id: d.cargoId, p_monto: d.monto, p_referencia: d.referencia, p_metodo: d.metodo ?? "spei", p_fecha: d.fecha ?? null, p_actor_id: actorId(q), p_minutes: minutos })) as Json;
      return { ...aResultado(j), saldoRestante: Number(j.saldo_restante ?? 0) };
    },
    async recibirWebhook(q, d) {
      return aResultado((await rpc("receive_payment_webhook", { p_clabe: d.clabe, p_monto: d.monto, p_referencia: d.referencia, p_metodo: d.metodo ?? "spei", p_fecha: d.fecha ?? null, p_payload: d.payload ?? {}, p_actor_id: actorId(q) })) as Json);
    },
    async listarPendientes(_a, filtro) {
      let q = sb.from("pagos_pendientes").select("id, tipo, estado, contrato_id, cargo_id, clabe, monto, fecha, metodo, referencia, comprobante_path, nota, motivo, pago_id, creado_por, resuelto_por").order("created_at", { ascending: false });
      if (filtro?.estado) q = q.eq("estado", filtro.estado);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as FilaPend[]).map((f): PagoPendiente => ({
        id: f.id, tipo: f.tipo, estado: f.estado, contratoId: f.contrato_id, cargoId: f.cargo_id, clabe: f.clabe, monto: deCentavos(aCentavos(f.monto)), fecha: f.fecha,
        metodo: f.metodo, referencia: f.referencia, comprobantePath: f.comprobante_path, nota: f.nota, motivo: f.motivo, pagoId: f.pago_id, creadoPor: f.creado_por, resueltoPor: f.resuelto_por,
      }));
    },
    async enviarComprobante(q, d, minutos = null) {
      return (await rpc("submit_payment_proof", { p_cargo_id: d.cargoId, p_monto: d.monto, p_fecha: d.fecha, p_metodo: d.metodo, p_comprobante_path: d.comprobantePath, p_nota: d.nota ?? null, p_actor_id: actorId(q), p_minutes: minutos })) as string;
    },
    async confirmarComprobante(q, id, minutos = null) { return (await rpc("confirm_payment_proof", { p_id: id, p_actor_id: actorId(q), p_minutes: minutos })) as string; },
    async rechazarComprobante(q, id, motivo, minutos = null) { await rpc("reject_payment_proof", { p_id: id, p_motivo: motivo, p_actor_id: actorId(q), p_minutes: minutos }); },
    async asignarPendiente(q, id, cargoId, minutos = null) {
      const j = (await rpc("assign_pending_payment", { p_id: id, p_cargo_id: cargoId, p_actor_id: actorId(q), p_minutes: minutos })) as Json;
      return { pagoId: j.pago_id as string, aplicado: Number(j.aplicado), resto: Number(j.resto) };
    },
    async descartarPendiente(q, id, motivo, minutos = null) { await rpc("discard_pending_payment", { p_id: id, p_motivo: motivo, p_actor_id: actorId(q), p_minutes: minutos }); },
  };
}
