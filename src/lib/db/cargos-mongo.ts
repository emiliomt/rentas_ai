import { calcularEstadoCargo, sumarDias } from "@/domain/estado-cargo";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import { filtroDeAlcance2, type ColeccionEscritura } from "./cluster-mongo";
import type { DocContrato } from "./cluster-transformar";
import { aCentavos, deCentavos } from "./transformar";
import { MINUTOS_ACCION, type Cargo, type CargoConSaldo, type EstadoCargo, type Ejecutor, type RepoCargos } from "./cargos-tipos";

export type DocCargo = {
  _id: string; contratoId: string; unidadId: string; propietarioId: string;
  periodo: string; montoCentavos: number; vence: string; estado: EstadoCargo; recordatoriosEnviados: number;
  /** Contador que se incrementa en cada cambio de pagos del cargo: fuerza conflicto de escritura entre transacciones concurrentes (equivale al `for update`). */
  version?: number;
};

/** Entrada de la bitácora append-only (colección `accionesLog`, equivale a action_log). */
export type EntradaBitacora = {
  tipo: string; ejecutor: Ejecutor; unidadId: string | null; contratoId: string | null; minutos: number; payload: Record<string, unknown>; aprobadoPor?: string | null;
};

export type PuertosCargos = {
  /** Centavos pagados por cargo (los pagos aún pueden vivir en Postgres). Solo incluye cargos con al menos un pago: `has(id)` significa «tiene pagos». */
  pagadoPorCargo(cargoIds: string[]): Promise<Map<string, number>>;
  diasGracia(): Promise<number>;
  hoy(): string;
  bitacora(e: EntradaBitacora): Promise<void>;
  /** Borra las marcas de recordatorio enviado de un cargo (recordatorios_log). */
  borrarRecordatorios(cargoId: string): Promise<void>;
};

export const INDICES_CARGOS = [
  { llave: { contratoId: 1, periodo: 1 }, opciones: { unique: true, name: "cargos_contrato_periodo_uniq" } },
  { llave: { estado: 1, vence: 1 }, opciones: { name: "cargos_estado_vence_idx" } },
  { llave: { propietarioId: 1, periodo: 1 }, opciones: { name: "cargos_alcance_idx" } },
];

const duplicado = (e: unknown) => (e as { code?: number })?.code === 11000;
const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const mxn = (c: number) => deCentavos(c).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

export const cargoDeDoc = (d: DocCargo): Cargo => ({
  id: d._id, contratoId: d.contratoId, unidadId: d.unidadId, propietarioId: d.propietarioId,
  periodo: d.periodo, monto: deCentavos(d.montoCentavos), vence: d.vence, estado: d.estado, recordatoriosEnviados: d.recordatoriosEnviados,
});

export function repositorioCargosMongo(
  c: { cargos: ColeccionEscritura<DocCargo>; contratos: ColeccionEscritura<DocContrato> },
  p: PuertosCargos,
): RepoCargos {
  async function conSaldo(docs: DocCargo[]): Promise<CargoConSaldo[]> {
    const pagado = await p.pagadoPorCargo(docs.map((d) => d._id));
    return docs.map((d) => ({ ...cargoDeDoc(d), pagado: deCentavos(pagado.get(d._id) ?? 0) }));
  }

  return {
    async listar(a: Actor, filtro) {
      const f: Record<string, unknown> = { ...filtroDeAlcance2(a) };
      if (filtro?.periodo) f.periodo = filtro.periodo;
      if (filtro?.contratoId) f.contratoId = filtro.contratoId;
      if (filtro?.estado) f.estado = filtro.estado;
      const docs = (await c.cargos.find(f).toArray()).sort((x, y) => x.vence.localeCompare(y.vence) || x._id.localeCompare(y._id));
      return conSaldo(docs);
    },
    async obtener(a, id) {
      const d = await c.cargos.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] });
      return d ? (await conSaldo([d]))[0]! : null;
    },

    async generar(quien, periodo, minutos = null) {
      if (!/^\d{4}-\d{2}-01$/.test(periodo ?? "")) throw err("periodo_invalido", "El periodo debe ser el primer día del mes");
      if (periodo > `${p.hoy().slice(0, 7)}-01`) throw err("periodo_invalido", "No se generan cargos de meses futuros");
      const contratos = (await c.contratos.find({ estado: "activo" }).toArray()).sort((x, y) => x._id.localeCompare(y._id));
      let creados = 0, yaExistian = 0, omitidos = 0;
      const creadosIds: string[] = [];
      for (const k of contratos) {
        if (await c.cargos.findOne({ contratoId: k._id, periodo })) { yaExistian++; continue; }
        const vence = sumarDias(periodo, k.diaPago - 1);
        if (vence < k.fechaInicio || vence > k.fechaFin) { omitidos++; continue; }
        const doc: DocCargo = {
          _id: crypto.randomUUID(), contratoId: k._id, unidadId: k.unidadId, propietarioId: k.propietarioId,
          periodo, montoCentavos: k.rentaCentavos, vence, estado: "pendiente", recordatoriosEnviados: 0,
        };
        try { await c.cargos.insertOne(doc); } catch (e) { if (duplicado(e)) { yaExistian++; continue; } throw e; } // otra ejecución en paralelo
        creados++; creadosIds.push(k._id);
        await p.bitacora({ tipo: "charge_created", ejecutor: quien, unidadId: k.unidadId, contratoId: k._id, minutos: 0,
          payload: { cargo_id: doc._id, periodo, monto: deCentavos(k.rentaCentavos), vence } });
      }
      if (creados > 0) {
        await p.bitacora({ tipo: "charges_generated", ejecutor: quien, unidadId: null, contratoId: null, minutos: minutos ?? MINUTOS_ACCION.charges_generated,
          payload: { periodo, creados, ya_existian: yaExistian, omitidos, contratos: creadosIds } });
      }
      return { periodo, creados, yaExistian, omitidos };
    },

    async actualizar(quien, id, { monto, vence }, minutos = null) {
      const d = await c.cargos.findOne({ _id: id });
      if (!d) throw err("no_encontrado", "El cargo no existe");
      if (!(monto > 0)) throw err("datos_invalidos", "El monto debe ser mayor a 0");
      if (!vence) throw err("datos_invalidos", "Indica la fecha de vencimiento");
      const montoC = aCentavos(monto);
      const pagado = (await p.pagadoPorCargo([id])).get(id) ?? 0;
      if (montoC < pagado) throw err("monto_menor_pagado", `Ya se pagó más que eso: el monto no puede ser menor a ${mxn(pagado)}`);
      const estado = calcularEstadoCargo(montoC, pagado, vence, await p.diasGracia(), p.hoy());
      await c.cargos.replaceOne({ _id: id }, { ...d, montoCentavos: montoC, vence, estado });
      await p.bitacora({ tipo: "charge_updated", ejecutor: quien, unidadId: d.unidadId, contratoId: d.contratoId, minutos: minutos ?? MINUTOS_ACCION.charge_updated,
        payload: { cargo_id: id, monto_antes: deCentavos(d.montoCentavos), monto_despues: monto, vence_antes: d.vence, vence_despues: vence } });
    },

    async eliminar(quien, id, minutos = null) {
      const d = await c.cargos.findOne({ _id: id });
      if (!d) throw err("no_encontrado", "El cargo no existe");
      if ((await p.pagadoPorCargo([id])).has(id)) throw err("dependientes", "Este cargo ya tiene pagos y no se puede eliminar. Quita primero los pagos.");
      await p.borrarRecordatorios(id);
      await c.cargos.deleteOne({ _id: id });
      await p.bitacora({ tipo: "charge_deleted", ejecutor: quien, unidadId: d.unidadId, contratoId: d.contratoId, minutos: minutos ?? MINUTOS_ACCION.charge_deleted,
        payload: { cargo_id: id, periodo: d.periodo, monto: deCentavos(d.montoCentavos) } });
    },

    async actualizarEstados() {
      const abiertos = await c.cargos.find({ estado: { $in: ["pendiente", "parcial", "vencido"] } }).toArray();
      const pagado = await p.pagadoPorCargo(abiertos.map((d) => d._id));
      const gracia = await p.diasGracia(), hoy = p.hoy();
      let n = 0;
      for (const d of abiertos) {
        const nuevo = calcularEstadoCargo(d.montoCentavos, pagado.get(d._id) ?? 0, d.vence, gracia, hoy);
        if (nuevo !== d.estado) { await c.cargos.replaceOne({ _id: d._id }, { ...d, estado: nuevo }); n++; }
      }
      if (n > 0) await p.bitacora({ tipo: "charge_states_updated", ejecutor: { tipo: "cron", id: null }, unidadId: null, contratoId: null, minutos: 0, payload: { actualizados: n } });
      return n;
    },
  };
}
