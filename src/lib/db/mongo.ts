import type { Actor, Configuracion, Propietario, Repositorio } from "./tipos";
import { configuracionDeDoc, propietarioDeDoc, type DocConfiguracion, type DocPropietario } from "./transformar";

/** Subconjunto de la API de colección de MongoDB que usa el piloto (permite una colección en memoria en pruebas). */
export interface ColeccionLike<T> {
  find(filtro: Record<string, unknown>, opciones?: { sort?: Record<string, 1 | -1>; limit?: number }): { toArray(): Promise<T[]> };
  findOne(filtro: Record<string, unknown>): Promise<T | null>;
}

/**
 * Sustituye a RLS: TODA consulta de propietarios pasa por aquí. Un propietario solo alcanza su propio _id;
 * un actor sin alcance válido no alcanza nada (filtro imposible), nunca "todo".
 */
export function filtroDeAlcance(actor: Actor): Record<string, unknown> {
  if (actor.rol === "admin") return {};
  if (actor.rol === "propietario" && actor.propietarioId) return { _id: actor.propietarioId };
  return { _id: { $in: [] } };
}

export function repositorioMongo(c: { propietarios: ColeccionLike<DocPropietario>; configuracion: ColeccionLike<DocConfiguracion> }): Repositorio {
  return {
    propietarios: {
      async listar(actor): Promise<Propietario[]> {
        const docs = await c.propietarios.find(filtroDeAlcance(actor)).toArray();
        return docs.map(propietarioDeDoc).sort((a, b) => a.nombre.localeCompare(b.nombre, "es-MX"));
      },
      async obtener(actor, id) {
        const filtro = actor.rol === "admin" ? { _id: id } : { $and: [filtroDeAlcance(actor), { _id: id }] };
        const d = await c.propietarios.findOne(filtro);
        return d ? propietarioDeDoc(d) : null;
      },
    },
    configuracion: {
      async obtener(): Promise<Configuracion | null> {
        const d = await c.configuracion.findOne({ _id: "global" });
        return d ? configuracionDeDoc(d) : null;
      },
    },
  };
}
