import type { TipoRecordatorio } from "@/domain/recordatorios";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import type { ColeccionEscritura } from "./cluster-mongo";
import type { DocCargo } from "./cargos-mongo";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora } from "./pagos-mongo";
import { MINUTOS_POR_ACCION } from "./bitacora-tipos";
import { TIPOS_RECORDATORIO, type MarcaRecordatorio, type RepoRecordatorios } from "./recordatorios-tipos";

export { INDICES_RECORDATORIOS } from "./bitacora-indices";

/** `_id` = `cargoId:tipo:fecha`: la llave determinista reemplaza a `unique (cargo_id, tipo, fecha)`. */
export type DocRecordatorio = { _id: string; cargoId: string; tipo: TipoRecordatorio; fecha: string; marcadoEnviadoEn: string | null; por: string | null };
export type ColeccionesRec = {
  recordatorios: ColeccionEscritura<DocRecordatorio>; cargos: ColeccionEscritura<DocCargo>; accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosRec = { enTransaccion<T>(fn: (c: ColeccionesRec) => Promise<T>): Promise<T>; lectura: ColeccionesRec; hoy(): string; ahora(): string };

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const idRecordatorio = (cargoId: string, tipo: string, fecha: string) => `${cargoId}:${tipo}:${fecha}`;

export function repositorioRecordatoriosMongo(p: PuertosRec): RepoRecordatorios & { borrarDeCargo(c: Pick<ColeccionesRec, "recordatorios">, cargoId: string): Promise<void> } {
  const validar = (tipo: string) => { if (!(TIPOS_RECORDATORIO as readonly string[]).includes(tipo)) throw err("datos_invalidos", "Tipo de recordatorio no válido"); };
  const bitacora = (c: ColeccionesRec, q: Ejecutor, tipo: "reminder_marked_sent" | "reminder_unmarked", cargo: DocCargo, minutos: number | null | undefined, total: number, rtipo: string) => {
    if (minutos != null && minutos < 0) throw err("datos_invalidos", "Los minutos no pueden ser negativos");
    return c.accionesLog.insertOne({
      _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId: cargo.unidadId, contratoId: cargo.contratoId, minutos: minutos ?? MINUTOS_POR_ACCION[tipo]!,
      aprobadoPor: null, payload: { cargo_id: cargo._id, tipo: rtipo, recordatorios_enviados: total }, creadoEn: p.ahora(),
    });
  };
  // Reescribir el cargo con `version + 1` hace chocar a dos transacciones concurrentes sobre el mismo cargo (equivale al UPDATE con bloqueo).
  const guardarCargo = (c: ColeccionesRec, cargo: DocCargo, total: number) => c.cargos.replaceOne({ _id: cargo._id }, { ...cargo, recordatoriosEnviados: total, version: (cargo.version ?? 0) + 1 });
  const cargoDe = async (c: ColeccionesRec, id: string) => { const x = await c.cargos.findOne({ _id: id }); if (!x) throw err("no_encontrado", "El cargo no existe"); return x; };

  async function marcarUnaVez(q: Ejecutor, cargoId: string, tipo: TipoRecordatorio, minutos: number | null | undefined) {
    return p.enTransaccion(async (c) => {
      const cargo = await cargoDe(c, cargoId);
      const fecha = p.hoy(), id = idRecordatorio(cargoId, tipo, fecha);
      if (await c.recordatorios.findOne({ _id: id })) return cargo.recordatoriosEnviados; // solo la primera marca del día suma
      await c.recordatorios.insertOne({ _id: id, cargoId, tipo, fecha, marcadoEnviadoEn: p.ahora(), por: UUID.test(q.id ?? "") ? q.id : null });
      const total = cargo.recordatoriosEnviados + 1;
      await guardarCargo(c, cargo, total);
      await bitacora(c, q, "reminder_marked_sent", cargo, minutos, total, tipo);
      return total;
    });
  }

  return {
    async marcasDelDia(a: Actor, fecha): Promise<MarcaRecordatorio[]> {
      if (a.rol !== "admin") return [];
      return (await p.lectura.recordatorios.find({ fecha }).toArray()).map((d) => ({ cargoId: d.cargoId, tipo: d.tipo, fecha: d.fecha, marcadoEnviadoEn: d.marcadoEnviadoEn }))
        .sort((x, y) => x.cargoId.localeCompare(y.cargoId) || x.tipo.localeCompare(y.tipo));
    },
    async marcarEnviado(q, cargoId, tipo, minutos = null) {
      validar(tipo);
      try { return await marcarUnaVez(q, cargoId, tipo, minutos); } catch (e) {
        // Carrera de dos marcas simultáneas: la clave duplicada aborta la transacción; se reintenta y ya encuentra la marca.
        if ((e as { code?: number }).code === 11000) return marcarUnaVez(q, cargoId, tipo, minutos);
        throw e;
      }
    },
    async deshacer(q, cargoId, tipo, minutos = null) {
      validar(tipo);
      return p.enTransaccion(async (c) => {
        const cargo = await cargoDe(c, cargoId);
        const id = idRecordatorio(cargoId, tipo, p.hoy());
        if (!(await c.recordatorios.findOne({ _id: id }))) return cargo.recordatoriosEnviados;
        await c.recordatorios.deleteOne({ _id: id });
        const total = Math.max(cargo.recordatoriosEnviados - 1, 0);
        await guardarCargo(c, cargo, total);
        await bitacora(c, q, "reminder_unmarked", cargo, minutos, total, tipo);
        return total;
      });
    },
    /** Puerto `borrarRecordatorios` de cargos: se llama dentro de la transacción de `delete_charge`. */
    async borrarDeCargo(c, cargoId) {
      for (const d of await c.recordatorios.find({ cargoId }).toArray()) await c.recordatorios.deleteOne({ _id: d._id });
    },
  };
}
