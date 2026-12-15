import type { Actor } from "./tipos";
import type { ColeccionLike } from "./mongo";
import type { DocBitacora } from "./pagos-mongo";
import { LIMITE_BITACORA, type Accion, type FiltroBitacora, type RepoBitacora, type ResumenMinutos } from "./bitacora-tipos";

export { INDICES_BITACORA, VALIDADOR_BITACORA } from "./bitacora-indices";

export const accionDeDoc = (d: DocBitacora): Accion => ({
  id: d._id, unidadId: d.unidadId, contratoId: d.contratoId, actorTipo: d.actorTipo === "usuario" ? "human" : "agent", actorId: d.actorId ?? "", tipo: d.tipo,
  minutos: d.minutos, aprobadoPor: d.aprobadoPor, payload: d.payload, creadoEn: d.creadoEn,
});
/** Filtro de rango por fecha (cadenas ISO: el orden alfabético es el cronológico). */
const rango = (r?: { desde?: string; hasta?: string }) => (r?.desde || r?.hasta ? { creadoEn: { ...(r.desde ? { $gte: r.desde } : {}), ...(r.hasta ? { $lt: r.hasta } : {}) } } : {});

/** Lectura de `accionesLog`. Nunca expone escritura: la colección es de solo inserción para el usuario de la app. */
export function repositorioBitacoraMongo(accionesLog: ColeccionLike<DocBitacora>): RepoBitacora {
  return {
    async listar(a: Actor, f: FiltroBitacora = {}) {
      if (a.rol !== "admin") return [];
      const filtro: Record<string, unknown> = { ...rango(f) };
      if (f.unidadId) filtro.unidadId = f.unidadId;
      if (f.contratoId) filtro.contratoId = f.contratoId;
      if (f.tipo) filtro.tipo = f.tipo;
      const limite = Math.min(Math.max(Math.trunc(f.limite ?? 100), 1), LIMITE_BITACORA);
      const docs = await accionesLog.find(filtro, { sort: { creadoEn: -1, _id: -1 }, limit: limite }).toArray();
      return docs.map(accionDeDoc);
    },
    async resumenMinutos(a, r): Promise<ResumenMinutos> {
      const vacio: ResumenMinutos = { totalMinutos: 0, acciones: 0, porActor: { human: 0, agent: 0 }, porTipo: [] };
      if (a.rol !== "admin") return vacio;
      // Para volúmenes grandes esto se cambia por un `aggregate` ($group por tipo y actorTipo) sin tocar la interfaz.
      const docs = await accionesLog.find(rango(r)).toArray();
      const porTipo = new Map<string, { tipo: string; acciones: number; minutos: number }>();
      for (const d of docs) {
        const t = porTipo.get(d.tipo) ?? { tipo: d.tipo, acciones: 0, minutos: 0 };
        t.acciones++; t.minutos += d.minutos; porTipo.set(d.tipo, t);
        vacio.porActor[d.actorTipo === "usuario" ? "human" : "agent"] += d.minutos;
        vacio.totalMinutos += d.minutos;
      }
      vacio.acciones = docs.length;
      vacio.porTipo = [...porTipo.values()].sort((x, y) => y.minutos - x.minutos || x.tipo.localeCompare(y.tipo));
      return vacio;
    },
  };
}
