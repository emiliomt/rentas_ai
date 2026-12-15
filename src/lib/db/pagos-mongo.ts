import { calcularEstadoCargo } from "@/domain/estado-cargo";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import { filtroDeAlcance2, type ColeccionEscritura } from "./cluster-mongo";
import type { DocContrato } from "./cluster-transformar";
import type { DocCargo } from "./cargos-mongo";
import type { Ejecutor } from "./cargos-tipos";
import { aCentavos, deCentavos } from "./transformar";
import {
  MINUTOS_PAGOS, type EntradaPago, type EntradaWebhook, type EstadoPendiente, type MetodoPago, type OrigenPago, type Pago,
  type PagoPendiente, type RepoPagos, type ResultadoConciliacion, type TipoPendiente,
} from "./pagos-tipos";

export type DocPago = {
  _id: string; cargoId: string; contratoId: string; unidadId: string; propietarioId: string;
  montoCentavos: number; fecha: string; metodo: MetodoPago; comprobantePath: string | null;
  registradoPor: string | null; liquidacionId: string | null; referencia: string | null; origen: OrigenPago; creadoEn: string;
};
export type DocPendiente = {
  _id: string; tipo: TipoPendiente; estado: EstadoPendiente; contratoId: string | null; cargoId: string | null; clabe: string | null;
  montoCentavos: number; fecha: string; metodo: MetodoPago; referencia: string | null; comprobantePath: string | null;
  nota: string | null; motivo: string | null; pagoId: string | null; creadoPor: string; resueltoPor: string | null; resueltoEn: string | null; creadoEn: string;
};
export type DocEvento = { _id: string /* = referencia */; clabe: string; montoCentavos: number; resultado: Record<string, unknown> | null; payload: Record<string, unknown>; creadoEn: string };
export type DocBitacora = {
  _id: string; tipo: string; actorTipo: Ejecutor["tipo"]; actorId: string | null; unidadId: string | null; contratoId: string | null;
  minutos: number; aprobadoPor: string | null; payload: Record<string, unknown>; creadoEn: string;
};

export type ColeccionesPagos = {
  pagos: ColeccionEscritura<DocPago>; pendientes: ColeccionEscritura<DocPendiente>; eventos: ColeccionEscritura<DocEvento>;
  cargos: ColeccionEscritura<DocCargo>; contratos: ColeccionEscritura<DocContrato>; accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosPagos = {
  /**
   * Ejecuta `fn` de forma ATÓMICA: si lanza, ninguna escritura queda. Con Atlas es una transacción multi-documento
   * (todas las colecciones reciben la misma sesión) con reintento de errores transitorios.
   */
  enTransaccion<T>(fn: (c: ColeccionesPagos) => Promise<T>): Promise<T>;
  /** Lectura fuera de transacción (listados). */
  lectura: ColeccionesPagos;
  diasGracia(): Promise<number>;
  hoy(): string;
  ahora(): string;
};

export const INDICES_PAGOS = [
  { coleccion: "pagos", llave: { cargoId: 1 }, opciones: { name: "pagos_cargo_idx" } },
  { coleccion: "pagos", llave: { cargoId: 1, referencia: 1 }, opciones: { unique: true, partialFilterExpression: { origen: "webhook", referencia: { $type: "string" } }, name: "pagos_webhook_ref_uniq" } },
  { coleccion: "pagos", llave: { propietarioId: 1, fecha: 1 }, opciones: { name: "pagos_alcance_idx" } },
  { coleccion: "pagos", llave: { liquidacionId: 1 }, opciones: { name: "pagos_liquidacion_idx" } },
  { coleccion: "pendientes", llave: { estado: 1, creadoEn: -1 }, opciones: { name: "pendientes_estado_idx" } },
  { coleccion: "pendientes", llave: { cargoId: 1 }, opciones: { partialFilterExpression: { cargoId: { $type: "string" } }, name: "pendientes_cargo_idx" } },
] as const;

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const mxn = (c: number) => deCentavos(c).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const duplicado = (e: unknown) => (e as { code?: number })?.code === 11000;
/** Señal interna: otra ejecución insertó el mismo evento entre la lectura y la escritura. Se reintenta una vez. */
class CarreraEvento extends Error {}

export const pagoDeDoc = (d: DocPago): Pago => ({
  id: d._id, cargoId: d.cargoId, contratoId: d.contratoId, unidadId: d.unidadId, propietarioId: d.propietarioId,
  monto: deCentavos(d.montoCentavos), fecha: d.fecha, metodo: d.metodo, comprobantePath: d.comprobantePath,
  liquidacionId: d.liquidacionId, referencia: d.referencia, origen: d.origen,
});
export const pendienteDeDoc = (d: DocPendiente): PagoPendiente => ({
  id: d._id, tipo: d.tipo, estado: d.estado, contratoId: d.contratoId, cargoId: d.cargoId, clabe: d.clabe, monto: deCentavos(d.montoCentavos),
  fecha: d.fecha, metodo: d.metodo, referencia: d.referencia, comprobantePath: d.comprobantePath, nota: d.nota, motivo: d.motivo,
  pagoId: d.pagoId, creadoPor: d.creadoPor, resueltoPor: d.resueltoPor,
});

export function repositorioPagosMongo(p: PuertosPagos): RepoPagos {
  const quienId = (q: Ejecutor, defecto: string) => q.id ?? defecto;
  const esHumano = (q: Ejecutor) => q.tipo === "usuario";
  const soloHumano = (q: Ejecutor, accion: string) => { if (!esHumano(q)) throw err("solo_humano", `Solo una persona puede ${accion}`); };

  async function bitacora(c: ColeccionesPagos, q: Ejecutor, tipo: string, unidadId: string | null, contratoId: string | null, minutos: number | null | undefined, payload: Record<string, unknown>, aprobadoPor: string | null = null) {
    if (minutos != null && minutos < 0) throw err("datos_invalidos", "Los minutos no pueden ser negativos");
    await c.accionesLog.insertOne({
      _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId, contratoId,
      minutos: minutos ?? MINUTOS_PAGOS[tipo as keyof typeof MINUTOS_PAGOS] ?? 0, aprobadoPor, payload, creadoEn: p.ahora(),
    });
  }
  const pagadoDe = async (c: ColeccionesPagos, cargoId: string) =>
    (await c.pagos.find({ cargoId }).toArray()).reduce((s, x) => s + x.montoCentavos, 0);

  /** Equivale a trg_pagos_recalcular + el `for update` del cargo: reescribe el cargo con versión nueva (conflicto entre transacciones). */
  async function recalcular(c: ColeccionesPagos, cargo: DocCargo) {
    const estado = calcularEstadoCargo(cargo.montoCentavos, await pagadoDe(c, cargo._id), cargo.vence, await p.diasGracia(), p.hoy());
    await c.cargos.replaceOne({ _id: cargo._id }, { ...cargo, estado, version: (cargo.version ?? 0) + 1 });
  }

  async function cargoOError(c: ColeccionesPagos, id: string) {
    const cargo = await c.cargos.findOne({ _id: id });
    if (!cargo) throw err("no_encontrado", "El cargo no existe");
    return cargo;
  }

  /** aplicar_pago_interno: topa en el saldo; devuelve null si no había saldo. */
  async function aplicar(c: ColeccionesPagos, q: Ejecutor, a: {
    cargoId: string; montoC: number; fecha: string; metodo: MetodoPago; referencia: string | null; origen: OrigenPago; comprobantePath: string | null; minutos: number | null;
  }): Promise<{ pagoId: string | null; aplicadoC: number; saldoRestanteC: number }> {
    const cargo = await cargoOError(c, a.cargoId);
    const saldo = cargo.montoCentavos - (await pagadoDe(c, a.cargoId));
    const aplicadoC = Math.min(a.montoC, Math.max(saldo, 0));
    if (aplicadoC <= 0) return { pagoId: null, aplicadoC: 0, saldoRestanteC: saldo };
    const pago: DocPago = {
      _id: crypto.randomUUID(), cargoId: cargo._id, contratoId: cargo.contratoId, unidadId: cargo.unidadId, propietarioId: cargo.propietarioId,
      montoCentavos: aplicadoC, fecha: a.fecha, metodo: a.metodo, comprobantePath: a.comprobantePath, registradoPor: q.id,
      liquidacionId: null, referencia: a.referencia, origen: a.origen, creadoEn: p.ahora(),
    };
    await c.pagos.insertOne(pago);
    await recalcular(c, cargo);
    await bitacora(c, q, "payment_registered", cargo.unidadId, cargo.contratoId, a.minutos, {
      pago_id: pago._id, cargo_id: cargo._id, monto: deCentavos(aplicadoC), fecha: a.fecha, metodo: a.metodo, origen: a.origen, referencia: a.referencia, con_comprobante: a.comprobantePath != null,
    });
    return { pagoId: pago._id, aplicadoC, saldoRestanteC: saldo - aplicadoC };
  }

  async function crearPendiente(c: ColeccionesPagos, q: Ejecutor, d: Omit<DocPendiente, "_id" | "estado" | "motivo" | "pagoId" | "resueltoPor" | "resueltoEn" | "creadoEn" | "comprobantePath" | "creadoPor"> & { comprobantePath?: string | null }, unidadId: string | null) {
    const doc: DocPendiente = { ...d, _id: crypto.randomUUID(), estado: "pendiente", motivo: null, pagoId: null, comprobantePath: d.comprobantePath ?? null, creadoPor: quienId(q, q.tipo), resueltoPor: null, resueltoEn: null, creadoEn: p.ahora() };
    await c.pendientes.insertOne(doc);
    return doc;
  }

  const validarFecha = (f: string | null | undefined) => { if (!f || f > p.hoy()) throw err("datos_invalidos", "La fecha del pago no puede ser futura"); };
  const validarMonto = (m: number) => { if (!(m > 0)) throw err("datos_invalidos", "El monto debe ser mayor a 0"); };
  const referenciaValida = (r: string) => { if (!r || r.trim() === "") throw err("datos_invalidos", "La referencia es obligatoria"); };
  const reintentable = async <T,>(fn: () => Promise<T>): Promise<T> => { try { return await fn(); } catch (e) { if (e instanceof CarreraEvento) return fn(); throw e; } };

  function resumen(c: ColeccionesPagos, extra: Partial<ResultadoConciliacion> & Pick<ResultadoConciliacion, "resultado">): ResultadoConciliacion {
    void c;
    return { pagos: [], aplicado: 0, excedente: 0, pendienteId: null, ...extra };
  }

  return {
    async listar(a: Actor, filtro) {
      const f: Record<string, unknown> = { ...filtroDeAlcance2(a) };
      if (filtro?.cargoId) f.cargoId = filtro.cargoId;
      if (filtro?.contratoId) f.contratoId = filtro.contratoId;
      return (await p.lectura.pagos.find(f).toArray()).sort((x, y) => y.fecha.localeCompare(x.fecha) || x._id.localeCompare(y._id)).map(pagoDeDoc);
    },
    async obtener(a, id) {
      const d = await p.lectura.pagos.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] });
      return d ? pagoDeDoc(d) : null;
    },

    async registrar(q, d: EntradaPago, minutos = null) {
      return p.enTransaccion(async (c) => {
        const cargo = await cargoOError(c, d.cargoId);
        validarMonto(d.monto); validarFecha(d.fecha);
        if (!d.metodo) throw err("datos_invalidos", "Selecciona el método de pago");
        const montoC = aCentavos(d.monto);
        const saldo = cargo.montoCentavos - (await pagadoDe(c, cargo._id));
        if (montoC > saldo) throw err("excede_saldo", `El pago excede el saldo del cargo (saldo disponible: ${mxn(saldo)})`);
        const pago: DocPago = {
          _id: crypto.randomUUID(), cargoId: cargo._id, contratoId: cargo.contratoId, unidadId: cargo.unidadId, propietarioId: cargo.propietarioId,
          montoCentavos: montoC, fecha: d.fecha, metodo: d.metodo, comprobantePath: d.comprobantePath ?? null, registradoPor: q.id,
          liquidacionId: null, referencia: null, origen: "manual", creadoEn: p.ahora(),
        };
        await c.pagos.insertOne(pago);
        await recalcular(c, cargo);
        await bitacora(c, q, "payment_registered", cargo.unidadId, cargo.contratoId, minutos, {
          pago_id: pago._id, cargo_id: cargo._id, monto: d.monto, fecha: d.fecha, metodo: d.metodo, con_comprobante: d.comprobantePath != null,
        });
        return pago._id;
      });
    },

    async eliminar(q, id, minutos = null) {
      await p.enTransaccion(async (c) => {
        const pago = await c.pagos.findOne({ _id: id });
        if (!pago) throw err("no_encontrado", "El pago no existe");
        if (pago.liquidacionId) throw err("congelado", "El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar");
        const cargo = await cargoOError(c, pago.cargoId);
        await c.pagos.deleteOne({ _id: id });
        await recalcular(c, cargo);
        await bitacora(c, q, "payment_deleted", pago.unidadId, pago.contratoId, minutos, { pago_id: id, cargo_id: pago.cargoId, monto: deCentavos(pago.montoCentavos), metodo: pago.metodo });
      });
    },

    async marcarCargoPagado(q, d, minutos = null) {
      const metodo = d.metodo ?? "spei";
      return p.enTransaccion(async (c) => {
        const actor: Ejecutor = { ...q, id: q.id ?? "mark_charge_paid" };
        validarMonto(d.monto); referenciaValida(d.referencia);
        const fecha = d.fecha ?? p.hoy(); validarFecha(fecha);
        const cargo = await cargoOError(c, d.cargoId);
        const contrato = await c.contratos.findOne({ _id: cargo.contratoId });
        const previo = (await c.pagos.find({ cargoId: cargo._id, referencia: d.referencia, origen: "webhook" }).toArray())[0];
        if (previo) return { ...resumen(c, { resultado: "conciliado", pagos: [previo._id], duplicado: true }), saldoRestante: 0 };
        const r = await aplicar(c, actor, { cargoId: cargo._id, montoC: aCentavos(d.monto), fecha, metodo, referencia: d.referencia, origen: "webhook", comprobantePath: null, minutos });
        const excC = aCentavos(d.monto) - r.aplicadoC;
        let pendienteId: string | null = null;
        if (excC > 0) {
          const pend = await crearPendiente(c, actor, { tipo: "excedente", contratoId: cargo.contratoId, cargoId: null, clabe: contrato?.clabe.referencia ?? null, montoCentavos: excC, fecha, metodo, referencia: d.referencia, nota: "Excedente sobre el saldo del cargo" }, cargo.unidadId);
          pendienteId = pend._id;
          await bitacora(c, actor, "payment_unmatched", cargo.unidadId, cargo.contratoId, 0, { pendiente_id: pend._id, tipo: "excedente", monto: deCentavos(excC), referencia: d.referencia });
        }
        const resultado = excC > 0 ? "excedente" : r.saldoRestanteC > 0 ? "parcial" : "conciliado";
        return { ...resumen(c, { resultado, pagos: r.pagoId ? [r.pagoId] : [], aplicado: deCentavos(r.aplicadoC), excedente: deCentavos(excC), pendienteId }), saldoRestante: deCentavos(r.saldoRestanteC) };
      });
    },

    async recibirWebhook(q, d: EntradaWebhook) {
      return reintentable(() => p.enTransaccion(async (c) => {
        const actor: Ejecutor = { ...q, id: q.id ?? "webhook" };
        validarMonto(d.monto); referenciaValida(d.referencia);
        if (!d.clabe || !/^[0-9]{18}$/.test(d.clabe)) throw err("datos_invalidos", "La CLABE debe tener 18 dígitos");
        const fecha = d.fecha ?? p.hoy(); validarFecha(fecha);
        const metodo = d.metodo ?? "spei";
        const payload = d.payload ?? {};
        if (Array.isArray(payload) || typeof payload !== "object") throw err("datos_invalidos", "El payload debe ser un objeto JSON");

        const previo = await c.eventos.findOne({ _id: d.referencia });
        if (previo) return { ...resumen(c, { resultado: "conciliado" }), ...((previo.resultado ?? {}) as Partial<ResultadoConciliacion>), duplicado: true };
        const montoC = aCentavos(d.monto);
        const evento: DocEvento = { _id: d.referencia, clabe: d.clabe, montoCentavos: montoC, resultado: null, payload, creadoEn: p.ahora() };
        try { await c.eventos.insertOne(evento); } catch (e) { if (duplicado(e)) throw new CarreraEvento(); throw e; }
        const cerrar = async (r: ResultadoConciliacion) => { await c.eventos.replaceOne({ _id: d.referencia }, { ...evento, resultado: r as unknown as Record<string, unknown> }); return r; };

        const contrato = await c.contratos.findOne({ "clabe.referencia": d.clabe, estado: "activo" });
        if (!contrato) {
          const pend = await crearPendiente(c, actor, { tipo: "sin_match", contratoId: null, cargoId: null, clabe: d.clabe, montoCentavos: montoC, fecha, metodo, referencia: d.referencia, nota: "No hay un contrato activo con esa CLABE" }, null);
          await bitacora(c, actor, "payment_unmatched", null, null, 0, { pendiente_id: pend._id, tipo: "sin_match", clabe: d.clabe, monto: d.monto, referencia: d.referencia });
          return cerrar(resumen(c, { resultado: "sin_match", pendienteId: pend._id, excedente: d.monto }));
        }

        const abiertos = (await c.cargos.find({ contratoId: contrato._id }).toArray()).filter((k) => k.estado !== "pagado")
          .sort((x, y) => x.vence.localeCompare(y.vence) || x.periodo.localeCompare(y.periodo)); // FIFO
        let restoC = montoC, ultSaldoC = 0;
        const pagos: string[] = [];
        for (const k of abiertos) {
          if (restoC <= 0) break;
          const r = await aplicar(c, actor, { cargoId: k._id, montoC: restoC, fecha, metodo, referencia: d.referencia, origen: "webhook", comprobantePath: null, minutos: null });
          if (r.pagoId) { pagos.push(r.pagoId); restoC -= r.aplicadoC; ultSaldoC = r.saldoRestanteC; }
        }
        let pendienteId: string | null = null;
        if (restoC > 0) {
          const pend = await crearPendiente(c, actor, { tipo: "excedente", contratoId: contrato._id, cargoId: null, clabe: d.clabe, montoCentavos: restoC, fecha, metodo, referencia: d.referencia,
            nota: pagos.length === 0 ? "El contrato no tiene cargos con saldo" : "Excedente sobre los cargos abiertos" }, contrato.unidadId);
          pendienteId = pend._id;
          await bitacora(c, actor, "payment_unmatched", contrato.unidadId, contrato._id, 0, { pendiente_id: pend._id, tipo: "excedente", monto: deCentavos(restoC), referencia: d.referencia });
        }
        const resultado = restoC > 0 ? "excedente" : ultSaldoC > 0 ? "parcial" : "conciliado";
        return cerrar(resumen(c, { resultado, pagos, aplicado: deCentavos(montoC - restoC), excedente: deCentavos(restoC), pendienteId }));
      }));
    },

    async listarPendientes(a, filtro) {
      if (a.rol !== "admin") return []; // RLS: solo admin lee pagos_pendientes
      const f: Record<string, unknown> = filtro?.estado ? { estado: filtro.estado } : {};
      return (await p.lectura.pendientes.find(f).toArray()).sort((x, y) => y.creadoEn.localeCompare(x.creadoEn)).map(pendienteDeDoc);
    },

    async enviarComprobante(q, d, minutos = null) {
      return p.enTransaccion(async (c) => {
        const cargo = await cargoOError(c, d.cargoId);
        const contrato = await c.contratos.findOne({ _id: cargo.contratoId });
        validarMonto(d.monto); validarFecha(d.fecha);
        if (!d.comprobantePath || d.comprobantePath.trim() === "") throw err("datos_invalidos", "Adjunta el comprobante");
        const saldo = cargo.montoCentavos - (await pagadoDe(c, cargo._id));
        const montoC = aCentavos(d.monto);
        if (montoC > saldo) throw err("excede_saldo", `El comprobante excede el saldo del cargo (saldo: ${deCentavos(saldo)})`);
        const nota = d.nota?.trim() ? d.nota.trim() : null;
        const pend = await crearPendiente(c, q, { tipo: "comprobante", contratoId: cargo.contratoId, cargoId: cargo._id, clabe: contrato?.clabe.referencia ?? null, montoCentavos: montoC, fecha: d.fecha, metodo: d.metodo, referencia: null, comprobantePath: d.comprobantePath, nota }, cargo.unidadId);
        await bitacora(c, q, "payment_proof_submitted", cargo.unidadId, cargo.contratoId, minutos, { pendiente_id: pend._id, cargo_id: cargo._id, monto: d.monto, metodo: d.metodo });
        return pend._id;
      });
    },

    async confirmarComprobante(q, id, minutos = null) {
      soloHumano(q, "confirmar un comprobante");
      return p.enTransaccion(async (c) => {
        const pend = await c.pendientes.findOne({ _id: id });
        if (!pend || pend.tipo !== "comprobante") throw err("no_encontrado", "El comprobante no existe");
        if (pend.estado !== "pendiente") throw err("ya_resuelto", "Este comprobante ya fue resuelto");
        const r = await aplicar(c, q, { cargoId: pend.cargoId!, montoC: pend.montoCentavos, fecha: pend.fecha, metodo: pend.metodo, referencia: pend.referencia, origen: "comprobante", comprobantePath: pend.comprobantePath, minutos });
        if (!r.pagoId || r.aplicadoC < pend.montoCentavos) throw err("datos_invalidos", `El cargo ya no tiene saldo suficiente para este comprobante (saldo: ${deCentavos(r.aplicadoC + r.saldoRestanteC)}). Recházalo o ajusta el cargo.`);
        await c.pendientes.replaceOne({ _id: id }, { ...pend, estado: "confirmado", pagoId: r.pagoId, resueltoPor: quienId(q, "usuario"), resueltoEn: p.ahora() });
        const contrato = pend.contratoId ? await c.contratos.findOne({ _id: pend.contratoId }) : null;
        await bitacora(c, q, "payment_proof_confirmed", contrato?.unidadId ?? null, pend.contratoId, minutos, { pendiente_id: id, pago_id: r.pagoId, cargo_id: pend.cargoId, monto: deCentavos(pend.montoCentavos) }, quienId(q, "usuario"));
        return r.pagoId;
      });
    },

    async rechazarComprobante(q, id, motivo, minutos = null) {
      soloHumano(q, "rechazar un comprobante");
      if (!motivo || motivo.trim() === "") throw err("datos_invalidos", "Indica el motivo del rechazo");
      await p.enTransaccion(async (c) => {
        const pend = await c.pendientes.findOne({ _id: id });
        if (!pend || pend.tipo !== "comprobante") throw err("no_encontrado", "El comprobante no existe");
        if (pend.estado !== "pendiente") throw err("ya_resuelto", "Este comprobante ya fue resuelto");
        const m = motivo.trim().slice(0, 500);
        await c.pendientes.replaceOne({ _id: id }, { ...pend, estado: "rechazado", motivo: m, resueltoPor: quienId(q, "usuario"), resueltoEn: p.ahora() });
        const contrato = pend.contratoId ? await c.contratos.findOne({ _id: pend.contratoId }) : null;
        await bitacora(c, q, "payment_proof_rejected", contrato?.unidadId ?? null, pend.contratoId, minutos, { pendiente_id: id, cargo_id: pend.cargoId, monto: deCentavos(pend.montoCentavos), motivo: m }, quienId(q, "usuario"));
      });
    },

    async asignarPendiente(q, id, cargoId, minutos = null) {
      soloHumano(q, "conciliar un pago");
      return p.enTransaccion(async (c) => {
        const pend = await c.pendientes.findOne({ _id: id });
        if (!pend || pend.tipo === "comprobante") throw err("no_encontrado", "El pago pendiente no existe");
        if (pend.estado !== "pendiente") throw err("ya_resuelto", "Este pago ya fue resuelto");
        const cargo = await cargoOError(c, cargoId);
        const r = await aplicar(c, q, { cargoId, montoC: pend.montoCentavos, fecha: pend.fecha, metodo: pend.metodo, referencia: pend.referencia, origen: "conciliacion", comprobantePath: null, minutos });
        if (!r.pagoId) throw err("datos_invalidos", "Ese cargo no tiene saldo pendiente");
        const restoC = pend.montoCentavos - r.aplicadoC;
        if (restoC > 0) await c.pendientes.replaceOne({ _id: id }, { ...pend, montoCentavos: restoC, tipo: "excedente" }); // el resto sigue por conciliar
        else await c.pendientes.replaceOne({ _id: id }, { ...pend, estado: "asignado", cargoId, contratoId: cargo.contratoId, pagoId: r.pagoId, resueltoPor: quienId(q, "usuario"), resueltoEn: p.ahora() });
        await bitacora(c, q, "pending_payment_assigned", cargo.unidadId, cargo.contratoId, minutos, { pendiente_id: id, cargo_id: cargoId, pago_id: r.pagoId, aplicado: deCentavos(r.aplicadoC), resto: deCentavos(restoC) }, quienId(q, "usuario"));
        return { pagoId: r.pagoId, aplicado: deCentavos(r.aplicadoC), resto: deCentavos(restoC) };
      });
    },

    async descartarPendiente(q, id, motivo, minutos = null) {
      soloHumano(q, "descartar un pago");
      if (!motivo || motivo.trim() === "") throw err("datos_invalidos", "Indica el motivo (por ejemplo, «devuelto al ordenante»)");
      await p.enTransaccion(async (c) => {
        const pend = await c.pendientes.findOne({ _id: id });
        if (!pend || pend.tipo === "comprobante") throw err("no_encontrado", "El pago pendiente no existe");
        if (pend.estado !== "pendiente") throw err("ya_resuelto", "Este pago ya fue resuelto");
        const m = motivo.trim().slice(0, 500);
        await c.pendientes.replaceOne({ _id: id }, { ...pend, estado: "descartado", motivo: m, resueltoPor: quienId(q, "usuario"), resueltoEn: p.ahora() });
        await bitacora(c, q, "pending_payment_discarded", null, pend.contratoId, minutos, { pendiente_id: id, monto: deCentavos(pend.montoCentavos), motivo: m }, quienId(q, "usuario"));
      });
    },
  };
}

/** Cierra el acoplamiento de la etapa de cargos: el puerto `pagadoPorCargo` ahora sale de la colección `pagos`. */
export function pagadoPorCargoMongo(pagos: Pick<ColeccionEscritura<DocPago>, "find">) {
  return async (cargoIds: string[]): Promise<Map<string, number>> => {
    const m = new Map<string, number>();
    for (const x of await pagos.find({ cargoId: { $in: cargoIds } }).toArray()) m.set(x.cargoId, (m.get(x.cargoId) ?? 0) + x.montoCentavos);
    return m;
  };
}
