import { comisionCentavos, type ModeloComision } from "@/domain/comision";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import { filtroDeAlcance2, type ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionLike } from "./mongo";
import type { DocPropiedad, DocUnidad } from "./cluster-transformar";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora, DocPago } from "./pagos-mongo";
import { aCentavos, deCentavos, type DocPropietario } from "./transformar";
import {
  MINUTOS_LIQ, type AprobacionGasto, type CategoriaGasto, type EntradaGasto, type EstadoLiquidacion, type Gasto, type Liquidacion,
  type MovimientosLiquidables, type RepoGastos, type RepoLiquidaciones, type ResultadoGeneracionLiq, type TipoComisionLiq, type VistaAprobacion,
} from "./liquidacion-tipos";

export type DocGasto = {
  _id: string; unidadId: string; propietarioId: string; concepto: string; categoria: CategoriaGasto; montoCentavos: number; fecha: string;
  proveedor: string | null; comprobantePath: string | null; cobrarAPropietario: boolean; registradoPor: string | null; liquidacionId: string | null;
  aprobacion: AprobacionGasto; aprobacionPor: string | null; aprobacionEn: string | null; aprobacionNota: string | null; creadoEn: string;
};
export type DocAprobacionGasto = {
  _id: string; gastoId: string; tokenHash: string; expiraEn: string; usadaEn: string | null;
  decision: "aprobado" | "rechazado" | "reemplazado" | null; creadaPor: string; creadoEn: string;
};
export type DocLiquidacion = {
  _id: string; propietarioId: string; periodo: string; rentasCentavos: number;
  comisionPct: number; comisionTipo: TipoComisionLiq; comisionValor: number; comisionTope: number | null; comisionCentavos: number;
  gastosCentavos: number; saldoAnteriorCentavos: number; netoCentavos: number; estado: EstadoLiquidacion;
  fechaPago: string | null; pagadaPor: string | null; montoTransferidoCentavos: number | null; referenciaPago: string | null; creadoEn: string; actualizadoEn: string;
};

export type ColeccionesLiq = {
  gastos: ColeccionEscritura<DocGasto>; aprobaciones: ColeccionEscritura<DocAprobacionGasto>; liquidaciones: ColeccionEscritura<DocLiquidacion>;
  pagos: ColeccionEscritura<DocPago>; propietarios: ColeccionLike<DocPropietario>; unidades: ColeccionLike<DocUnidad>; propiedades: ColeccionLike<DocPropiedad>;
  accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosLiq = {
  /** Ejecución atómica (transacción de Atlas con todas las colecciones en la misma sesión). */
  enTransaccion<T>(fn: (c: ColeccionesLiq) => Promise<T>): Promise<T>;
  lectura: ColeccionesLiq;
  hoy(): string;
  ahora(): string;
  /** configuracion.umbral_aprobacion_gasto, en centavos. */
  umbralAprobacionCentavos(): Promise<number>;
  /** 64 caracteres hexadecimales aleatorios. */
  nuevoToken(): string;
};

export { INDICES_LIQUIDACION } from "./liquidacion-indices";

/** Token aleatorio de 256 bits en hexadecimal (64 caracteres), igual de largo que el de la base de datos. */
export function tokenSeguro(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
export async function sha256Hex(texto: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("");
}

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const mxn = (c: number) => deCentavos(c).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const PENDIENTE: AprobacionGasto = "pendiente_aprobacion_propietario";
const COBRABLE = (g: DocGasto) => g.cobrarAPropietario && (g.aprobacion === "no_requerida" || g.aprobacion === "aprobado");
const mesSiguiente = (periodo: string) => { const [y, m] = periodo.split("-").map(Number) as [number, number]; return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
const mesDe = (fecha: string) => `${fecha.slice(0, 7)}-01`;

export const gastoDeDoc = (d: DocGasto): Gasto => ({
  id: d._id, unidadId: d.unidadId, propietarioId: d.propietarioId, concepto: d.concepto, categoria: d.categoria, monto: deCentavos(d.montoCentavos), fecha: d.fecha,
  proveedor: d.proveedor, comprobantePath: d.comprobantePath, cobrarAPropietario: d.cobrarAPropietario, liquidacionId: d.liquidacionId,
  aprobacion: d.aprobacion, aprobacionPor: d.aprobacionPor, aprobacionEn: d.aprobacionEn, aprobacionNota: d.aprobacionNota,
});
export const liquidacionDeDoc = (d: DocLiquidacion): Liquidacion => ({
  id: d._id, propietarioId: d.propietarioId, periodo: d.periodo, rentasCobradas: deCentavos(d.rentasCentavos),
  comisionPct: d.comisionPct, comisionTipo: d.comisionTipo, comisionValor: d.comisionValor, comisionTope: d.comisionTope, comision: deCentavos(d.comisionCentavos),
  gastos: deCentavos(d.gastosCentavos), saldoAnterior: deCentavos(d.saldoAnteriorCentavos), neto: deCentavos(d.netoCentavos), estado: d.estado,
  fechaPago: d.fechaPago, montoTransferido: d.montoTransferidoCentavos == null ? null : deCentavos(d.montoTransferidoCentavos), referenciaPago: d.referenciaPago,
});

/** Modelo comercial del propietario (documento Mongo) en la forma que usa el dominio. */
export function modeloDeDoc(p: DocPropietario): ModeloComision {
  const m = p.modeloComision;
  return { tipo: m.tipo, valor: m.tipo === "fija" ? deCentavos(m.cuotaCentavos ?? 0) : (m.porcentaje ?? 0), tope: m.topeCentavos == null ? null : deCentavos(m.topeCentavos) };
}

export function repositoriosLiquidacionMongo(p: PuertosLiq): { gastos: RepoGastos; liquidaciones: RepoLiquidaciones } {
  async function bitacora(c: ColeccionesLiq, q: Ejecutor, tipo: string, unidadId: string | null, minutos: number | null | undefined, payload: Record<string, unknown>, aprobadoPor: string | null = null) {
    if (minutos != null && minutos < 0) throw err("datos_invalidos", "Los minutos no pueden ser negativos");
    await c.accionesLog.insertOne({
      _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId, contratoId: null,
      minutos: minutos ?? MINUTOS_LIQ[tipo as keyof typeof MINUTOS_LIQ] ?? 0, aprobadoPor, payload, creadoEn: p.ahora(),
    });
  }
  const validarFecha = (f: string | null | undefined) => { if (!f || f > p.hoy()) throw err("datos_invalidos", "La fecha del gasto no puede ser futura"); };
  const congelado = (g: DocGasto) => { if (g.liquidacionId) throw err("congelado", "El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar"); };
  const limpio = (s: string | null | undefined) => (s && s.trim() !== "" ? s.trim() : null);

  const gastos: RepoGastos = {
    async listar(a: Actor, filtro) {
      const f: Record<string, unknown> = { ...filtroDeAlcance2(a) };
      if (filtro?.unidadId) f.unidadId = filtro.unidadId;
      if (filtro?.aprobacion) f.aprobacion = filtro.aprobacion;
      return (await p.lectura.gastos.find(f).toArray()).sort((x, y) => y.fecha.localeCompare(x.fecha) || x._id.localeCompare(y._id)).map(gastoDeDoc);
    },
    async obtener(a, id) {
      const d = await p.lectura.gastos.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] });
      return d ? gastoDeDoc(d) : null;
    },

    async registrar(q, d: EntradaGasto, minutos = null) {
      return p.enTransaccion(async (c) => {
        const u = await c.unidades.findOne({ _id: d.unidadId });
        if (!u) throw err("no_encontrado", "La unidad no existe");
        if (!d.concepto || d.concepto.trim() === "") throw err("datos_invalidos", "Describe el gasto");
        if (!d.categoria) throw err("datos_invalidos", "Selecciona la categoría");
        if (!(d.monto > 0)) throw err("datos_invalidos", "El monto debe ser mayor a 0");
        validarFecha(d.fecha);
        const montoC = aCentavos(d.monto), cobrar = d.cobrar ?? true;
        const aprobacion: AprobacionGasto = cobrar && montoC > (await p.umbralAprobacionCentavos()) ? PENDIENTE : "no_requerida";
        const doc: DocGasto = {
          _id: crypto.randomUUID(), unidadId: u._id, propietarioId: u.propietarioId, concepto: d.concepto.trim(), categoria: d.categoria, montoCentavos: montoC, fecha: d.fecha,
          proveedor: limpio(d.proveedor), comprobantePath: d.comprobantePath ?? null, cobrarAPropietario: cobrar, registradoPor: q.id, liquidacionId: null,
          aprobacion, aprobacionPor: null, aprobacionEn: null, aprobacionNota: null, creadoEn: p.ahora(),
        };
        await c.gastos.insertOne(doc);
        await bitacora(c, q, "expense_registered", u._id, minutos, { gasto_id: doc._id, monto: d.monto, categoria: d.categoria, cobrar_a_propietario: cobrar, con_comprobante: d.comprobantePath != null, aprobacion });
        return doc._id;
      });
    },

    async actualizar(q, id, d, minutos = null) {
      await p.enTransaccion(async (c) => {
        const g = await c.gastos.findOne({ _id: id });
        if (!g) throw err("no_encontrado", "El gasto no existe");
        if (!d.concepto || d.concepto.trim() === "") throw err("datos_invalidos", "Describe el gasto");
        if (!(d.monto > 0)) throw err("datos_invalidos", "El monto debe ser mayor a 0");
        validarFecha(d.fecha);
        congelado(g);
        const montoC = aCentavos(d.monto), cobrar = d.cobrar ?? true;
        const requiere = cobrar && montoC > (await p.umbralAprobacionCentavos());
        // Una aprobación solo vale para lo que el propietario vio: si cambia el monto o se vuelve a cobrar, hay que pedirla de nuevo.
        const aprob: AprobacionGasto = !requiere ? "no_requerida"
          : g.aprobacion === "aprobado" && g.montoCentavos === montoC && g.cobrarAPropietario ? "aprobado"
          : PENDIENTE;
        if (aprob !== g.aprobacion || (g.aprobacion === PENDIENTE && g.montoCentavos !== montoC)) {
          for (const ap of await c.aprobaciones.find({ gastoId: id, usadaEn: null }).toArray()) {
            await c.aprobaciones.replaceOne({ _id: ap._id }, { ...ap, usadaEn: p.ahora(), decision: "reemplazado" });
          }
        }
        const igual = aprob === g.aprobacion;
        await c.gastos.replaceOne({ _id: id }, {
          ...g, concepto: d.concepto.trim(), categoria: d.categoria, montoCentavos: montoC, fecha: d.fecha, proveedor: limpio(d.proveedor), cobrarAPropietario: cobrar,
          comprobantePath: d.comprobantePath ?? g.comprobantePath, aprobacion: aprob,
          aprobacionPor: igual ? g.aprobacionPor : null, aprobacionEn: igual ? g.aprobacionEn : null, aprobacionNota: igual ? g.aprobacionNota : null,
        });
        await bitacora(c, q, "expense_updated", g.unidadId, minutos, { gasto_id: id, monto_antes: deCentavos(g.montoCentavos), monto_despues: d.monto, aprobacion: aprob });
      });
    },

    async eliminar(q, id, minutos = null) {
      await p.enTransaccion(async (c) => {
        const g = await c.gastos.findOne({ _id: id });
        if (!g) throw err("no_encontrado", "El gasto no existe");
        congelado(g);
        for (const ap of await c.aprobaciones.find({ gastoId: id }).toArray()) await c.aprobaciones.deleteOne({ _id: ap._id }); // on delete cascade
        await c.gastos.deleteOne({ _id: id });
        await bitacora(c, q, "expense_deleted", g.unidadId, minutos, { gasto_id: id, monto: deCentavos(g.montoCentavos), concepto: g.concepto });
      });
    },

    async solicitarAprobacion(q, gastoId, dias = 7, minutos = null) {
      if (!Number.isInteger(dias) || dias < 1 || dias > 30) throw err("datos_invalidos", "La vigencia del enlace debe ser de 1 a 30 días");
      return p.enTransaccion(async (c) => {
        const g = await c.gastos.findOne({ _id: gastoId });
        if (!g) throw err("no_encontrado", "El gasto no existe");
        if (g.aprobacion !== PENDIENTE) throw err("datos_invalidos", "Este gasto no está pendiente de aprobación");
        for (const ap of await c.aprobaciones.find({ gastoId, usadaEn: null }).toArray()) {
          await c.aprobaciones.replaceOne({ _id: ap._id }, { ...ap, usadaEn: p.ahora(), decision: "reemplazado" }); // un solo enlace vigente por gasto
        }
        const token = p.nuevoToken();
        await c.aprobaciones.insertOne({
          _id: crypto.randomUUID(), gastoId, tokenHash: await sha256Hex(token), expiraEn: new Date(new Date(p.ahora()).getTime() + dias * 86_400_000).toISOString(),
          usadaEn: null, decision: null, creadaPor: q.id ?? q.tipo, creadoEn: p.ahora(),
        });
        await bitacora(c, q, "expense_approval_requested", g.unidadId, minutos, { gasto_id: gastoId, monto: deCentavos(g.montoCentavos), vigencia_dias: dias });
        return token;
      });
    },

    async consultarAprobacion(token): Promise<VistaAprobacion> {
      if (!token || !/^[0-9a-f]{64}$/.test(token)) return { estado: "invalida" };
      const t = await p.lectura.aprobaciones.findOne({ tokenHash: await sha256Hex(token) });
      if (!t) return { estado: "invalida" };
      const g = await p.lectura.gastos.findOne({ _id: t.gastoId });
      const u = g ? await p.lectura.unidades.findOne({ _id: g.unidadId }) : null;
      const pr = u ? await p.lectura.propiedades.findOne({ _id: u.propiedadId }) : null;
      const po = g ? await p.lectura.propietarios.findOne({ _id: g.propietarioId }) : null;
      return {
        estado: t.usadaEn ? "usada" : t.expiraEn < p.ahora() ? "expirada" : "valida", decision: t.decision, expiraEn: t.expiraEn,
        ...(g ? { gasto: { concepto: g.concepto, monto: deCentavos(g.montoCentavos), fecha: g.fecha, categoria: g.categoria, proveedor: g.proveedor, propiedad: pr?.nombre ?? "", unidad: u?.identificador ?? "", propietario: po?.nombre ?? "" } } : {}),
      };
    },

    async decidirAprobacion(token, decision, nota = null) {
      if (decision !== "aprobar" && decision !== "rechazar") throw err("datos_invalidos", "Decisión no válida");
      if (!token || !/^[0-9a-f]{64}$/.test(token)) throw err("enlace_invalido", "El enlace no es válido");
      return p.enTransaccion(async (c) => {
        const t = await c.aprobaciones.findOne({ tokenHash: await sha256Hex(token) });
        if (!t) throw err("enlace_invalido", "El enlace no es válido");
        if (t.usadaEn) throw err("enlace_invalido", "Este enlace ya se usó");
        if (t.expiraEn < p.ahora()) throw err("enlace_invalido", "El enlace venció: pide uno nuevo a tu administrador");
        const g = await c.gastos.findOne({ _id: t.gastoId });
        if (!g || g.aprobacion !== PENDIENTE) throw err("datos_invalidos", "Este gasto ya no está pendiente de aprobación");
        const quien = `owner:${g.propietarioId}`, n = limpio(nota)?.slice(0, 500) ?? null, ahora = p.ahora();
        const aprobar = decision === "aprobar";
        await c.gastos.replaceOne({ _id: g._id }, aprobar
          ? { ...g, aprobacion: "aprobado", aprobacionPor: quien, aprobacionEn: ahora, aprobacionNota: n }
          : { ...g, aprobacion: "rechazado", cobrarAPropietario: false, aprobacionPor: quien, aprobacionEn: ahora, aprobacionNota: n }); // si no lo acepta, no se le cobra
        await c.aprobaciones.replaceOne({ _id: t._id }, { ...t, usadaEn: ahora, decision: aprobar ? "aprobado" : "rechazado" });
        await bitacora(c, { tipo: "usuario", id: quien }, aprobar ? "expense_approved" : "expense_rejected", g.unidadId, null,
          { gasto_id: g._id, monto: deCentavos(g.montoCentavos), nota: n, canal: "enlace" }, quien);
        return aprobar ? "aprobado" : "rechazado";
      });
    },
  };

  const liquidaciones: RepoLiquidaciones = {
    async listar(a, filtro) {
      const f: Record<string, unknown> = { ...filtroDeAlcance2(a) };
      if (filtro?.propietarioId) f.propietarioId = filtro.propietarioId;
      if (filtro?.estado) f.estado = filtro.estado;
      return (await p.lectura.liquidaciones.find(f).toArray()).sort((x, y) => y.periodo.localeCompare(x.periodo)).map(liquidacionDeDoc);
    },
    async obtener(a, id) {
      const d = await p.lectura.liquidaciones.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] });
      return d ? liquidacionDeDoc(d) : null;
    },

    async movimientos(a, { propietarioId, liquidacionId, hasta }): Promise<MovimientosLiquidables> {
      if (a.rol !== "admin" && a.propietarioId !== propietarioId) return { pagos: [], gastos: [] };
      const antes = (f: string) => !hasta || f < hasta;
      const pagos = (await p.lectura.pagos.find({ propietarioId, liquidacionId }).toArray()).filter((x) => antes(x.fecha));
      const gs = (await p.lectura.gastos.find({ propietarioId, liquidacionId }).toArray()).filter((x) => antes(x.fecha));
      return {
        pagos: pagos.sort((x, y) => x.fecha.localeCompare(y.fecha)).map((x) => ({ pagoId: x._id, fecha: x.fecha, monto: deCentavos(x.montoCentavos), unidadId: x.unidadId, contratoId: x.contratoId, liquidacionId: x.liquidacionId })),
        gastos: gs.sort((x, y) => x.fecha.localeCompare(y.fecha)).map(gastoDeDoc),
      };
    },

    async generar(q, propietarioId, periodo, minutos = null): Promise<ResultadoGeneracionLiq> {
      if (!/^\d{4}-\d{2}-01$/.test(periodo ?? "")) throw err("periodo_invalido", "El periodo debe ser el primer día del mes");
      if (periodo > mesDe(p.hoy())) throw err("periodo_invalido", "No se liquidan meses futuros");
      return p.enTransaccion(async (c) => {
        const o = await c.propietarios.findOne({ _id: propietarioId });
        if (!o) throw err("no_encontrado", "El propietario no existe");
        const ex = await c.liquidaciones.findOne({ propietarioId, periodo });
        if (ex?.estado === "pagada") throw err("congelado", "La liquidación de ese periodo ya está pagada");
        const todas = await c.liquidaciones.find({ propietarioId }).toArray();
        const abierto = todas.filter((l) => l.estado === "borrador" && l.periodo < periodo).map((l) => l.periodo).sort()[0];
        if (abierto) throw err("liquidacion_previa_abierta", `Cierra primero la liquidación pendiente de ${abierto.slice(0, 7)}`);

        const fin = mesSiguiente(periodo);
        const cobradoC = (await c.pagos.find({ propietarioId, liquidacionId: null }).toArray()).filter((x) => x.fecha < fin).reduce((s, x) => s + x.montoCentavos, 0);
        const gs = (await c.gastos.find({ propietarioId, liquidacionId: null }).toArray()).filter((x) => x.fecha < fin);
        const gastosC = gs.filter(COBRABLE).reduce((s, x) => s + x.montoCentavos, 0);
        const pend = gs.filter((x) => x.cobrarAPropietario && x.aprobacion === PENDIENTE);
        const pendC = pend.reduce((s, x) => s + x.montoCentavos, 0);

        const previa = todas.filter((l) => l.periodo < periodo).sort((x, y) => y.periodo.localeCompare(x.periodo))[0];
        const saldoC = Math.min(previa?.netoCentavos ?? 0, 0);
        const modelo = modeloDeDoc(o);
        const comisionC = comisionCentavos(modelo, cobradoC);
        const netoC = cobradoC - comisionC - gastosC + saldoC;
        if (!ex && cobradoC === 0 && gastosC === 0 && saldoC === 0) throw err("sin_movimientos", "No hay movimientos que liquidar en este periodo");

        const comisionPct = modelo.tipo === "fija" ? 0 : Math.min(modelo.valor, 100);
        const ahora = p.ahora();
        const doc: DocLiquidacion = {
          _id: ex?._id ?? crypto.randomUUID(), propietarioId, periodo, rentasCentavos: cobradoC, comisionPct, comisionTipo: modelo.tipo, comisionValor: modelo.valor,
          comisionTope: modelo.tipo === "porcentaje_con_tope" ? (modelo.tope ?? null) : null, comisionCentavos: comisionC, gastosCentavos: gastosC,
          saldoAnteriorCentavos: saldoC, netoCentavos: netoC, estado: "borrador", fechaPago: null, pagadaPor: null, montoTransferidoCentavos: null, referenciaPago: null,
          creadoEn: ex?.creadoEn ?? ahora, actualizadoEn: ahora,
        };
        if (ex) await c.liquidaciones.replaceOne({ _id: ex._id }, doc); else await c.liquidaciones.insertOne(doc);
        const nueva = !ex;
        await bitacora(c, q, "settlement_generated", null, minutos, {
          liquidacion_id: doc._id, propietario_id: propietarioId, periodo, rentas_cobradas: deCentavos(cobradoC), comision: deCentavos(comisionC), comision_tipo: modelo.tipo,
          gastos: deCentavos(gastosC), saldo_anterior: deCentavos(saldoC), neto: deCentavos(netoC), gastos_pendientes_aprobacion: pend.length, creada: nueva,
        });
        return {
          id: doc._id, creada: nueva, rentasCobradas: deCentavos(cobradoC), comisionPct, comisionTipo: modelo.tipo, comision: deCentavos(comisionC), gastos: deCentavos(gastosC),
          saldoAnterior: deCentavos(saldoC), neto: deCentavos(netoC), gastosPendientes: pend.length, gastosPendientesMonto: deCentavos(pendC),
        };
      });
    },

    async eliminarBorrador(q, id, minutos = null) {
      await p.enTransaccion(async (c) => {
        const l = await c.liquidaciones.findOne({ _id: id });
        if (!l) throw err("no_encontrado", "La liquidación no existe");
        if (l.estado !== "borrador") throw err("congelado", "Solo se pueden eliminar liquidaciones en borrador");
        await c.liquidaciones.deleteOne({ _id: id });
        await bitacora(c, q, "settlement_draft_deleted", null, minutos, { liquidacion_id: id, propietario_id: l.propietarioId, periodo: l.periodo });
      });
    },

    async marcarPagada(q, id, fecha, montoTransferido = null, referencia = null) {
      await p.enTransaccion(async (c) => {
        const l = await c.liquidaciones.findOne({ _id: id });
        if (!l) throw err("no_encontrado", "La liquidación no existe");
        if (l.estado === "pagada") throw err("congelado", "La liquidación ya está pagada");
        if (!fecha || fecha > p.hoy()) throw err("datos_invalidos", "La fecha de pago de la liquidación no puede ser futura");

        // Lo que se dispersó debe coincidir con el neto (un neto negativo no se dispersa: se arrastra).
        const debeC = Math.max(l.netoCentavos, 0);
        const montoC = montoTransferido == null ? debeC : aCentavos(montoTransferido);
        if (montoC !== debeC) throw err("monto_no_coincide", `El monto transferido (${mxn(montoC)}) no coincide con el neto de la liquidación (${mxn(debeC)})`);
        const ref = limpio(referencia);
        if (debeC > 0 && !ref) throw err("datos_invalidos", "Indica la referencia de la transferencia (clave de rastreo o folio)");
        if (ref && ref.length > 120) throw err("datos_invalidos", "La referencia es demasiado larga (máximo 120 caracteres)");

        const pendiente = (await c.liquidaciones.find({ propietarioId: l.propietarioId, estado: "borrador" }).toArray()).filter((x) => x.periodo < l.periodo).map((x) => x.periodo).sort()[0];
        if (pendiente) throw err("liquidacion_previa_abierta", `Cierra primero la liquidación pendiente de ${pendiente.slice(0, 7)}`);

        const fin = mesSiguiente(l.periodo);
        const pagos = (await c.pagos.find({ propietarioId: l.propietarioId, liquidacionId: null }).toArray()).filter((x) => x.fecha < fin);
        const gastos = (await c.gastos.find({ propietarioId: l.propietarioId, liquidacionId: null }).toArray()).filter((x) => x.fecha < fin).filter(COBRABLE);
        const cobradoC = pagos.reduce((s, x) => s + x.montoCentavos, 0), gastosC = gastos.reduce((s, x) => s + x.montoCentavos, 0);
        if (cobradoC !== l.rentasCentavos || gastosC !== l.gastosCentavos) {
          throw err("desactualizada", "La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada");
        }
        for (const x of pagos) await c.pagos.replaceOne({ _id: x._id }, { ...x, liquidacionId: l._id });
        for (const x of gastos) await c.gastos.replaceOne({ _id: x._id }, { ...x, liquidacionId: l._id });
        await c.liquidaciones.replaceOne({ _id: l._id }, { ...l, estado: "pagada", fechaPago: fecha, pagadaPor: q.id, montoTransferidoCentavos: montoC, referenciaPago: ref, actualizadoEn: p.ahora() });
        await bitacora(c, q, "settlement_paid", null, null, {
          liquidacion_id: l._id, propietario_id: l.propietarioId, periodo: l.periodo, neto: deCentavos(l.netoCentavos), fecha_pago: fecha, monto_transferido: deCentavos(montoC), referencia: ref,
        });
      });
    },
  };
  return { gastos, liquidaciones };
}
