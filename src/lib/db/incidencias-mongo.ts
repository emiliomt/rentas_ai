import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import { filtroDeAlcance2, type ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionLike } from "./mongo";
import type { DocUnidad } from "./cluster-transformar";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora } from "./pagos-mongo";
import { MINUTOS_INC, type CambioIncidencia, type EntradaIncidencia, type Incidencia, type RepoIncidencias } from "./incidencias-tipos";

export type DocIncidencia = {
  _id: string; unidadId: string; propietarioId: string; descripcion: string; prioridad: Incidencia["prioridad"]; estado: Incidencia["estado"];
  fotos: string[]; fecha: string; resueltaEn: string | null; creadoEn: string; actualizadoEn: string;
};
export type ColeccionesInc = {
  incidencias: ColeccionEscritura<DocIncidencia>; unidades: ColeccionLike<DocUnidad>; accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosInc = { enTransaccion<T>(fn: (c: ColeccionesInc) => Promise<T>): Promise<T>; lectura: ColeccionesInc; hoy(): string; ahora(): string };

export { INDICES_INCIDENCIAS } from "./operaciones-indices";

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
export const incidenciaDeDoc = (d: DocIncidencia): Incidencia => ({
  id: d._id, unidadId: d.unidadId, propietarioId: d.propietarioId, descripcion: d.descripcion, prioridad: d.prioridad, estado: d.estado,
  fotos: [...d.fotos], fecha: d.fecha, resueltaEn: d.resueltaEn,
});

export function repositorioIncidenciasMongo(p: PuertosInc): RepoIncidencias {
  const PRIORIDADES = ["baja", "media", "alta", "urgente"], ESTADOS = ["abierta", "en_proceso", "resuelta", "cerrada"];
  function validar(descripcion: string, fotos: string[] | null | undefined) {
    if (!descripcion || descripcion.trim() === "") throw err("datos_invalidos", "Describe la incidencia");
    if (descripcion.length > 2000) throw err("datos_invalidos", "La descripción es demasiado larga (máximo 2000 caracteres)");
    if (fotos && fotos.length > 10) throw err("datos_invalidos", "Máximo 10 fotos por incidencia");
  }
  const bitacora = (c: ColeccionesInc, q: Ejecutor, tipo: string, unidadId: string, minutos: number | null | undefined, payload: Record<string, unknown>) => {
    if (minutos != null && minutos < 0) throw err("datos_invalidos", "Los minutos no pueden ser negativos");
    return c.accionesLog.insertOne({
      _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId, contratoId: null,
      minutos: minutos ?? MINUTOS_INC[tipo as keyof typeof MINUTOS_INC] ?? 0, aprobadoPor: null, payload, creadoEn: p.ahora(),
    });
  };
  // Mismo efecto que trg_incidencia_resuelta: resueltaEn se fija al resolver/cerrar y se limpia al reabrir.
  const resuelta = (estado: string, previa: string | null) => (estado === "resuelta" || estado === "cerrada" ? previa ?? p.hoy() : null);

  return {
    async listar(a: Actor, filtro) {
      const f: Record<string, unknown> = { ...filtroDeAlcance2(a) };
      if (filtro?.unidadId) f.unidadId = filtro.unidadId;
      if (filtro?.estado) f.estado = filtro.estado;
      return (await p.lectura.incidencias.find(f).toArray()).sort((x, y) => y.fecha.localeCompare(x.fecha) || x._id.localeCompare(y._id)).map(incidenciaDeDoc);
    },
    async obtener(a, id) {
      const d = await p.lectura.incidencias.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] });
      return d ? incidenciaDeDoc(d) : null;
    },
    async crear(q, d: EntradaIncidencia, minutos = null) {
      return p.enTransaccion(async (c) => {
        const u = await c.unidades.findOne({ _id: d.unidadId });
        if (!u) throw err("no_encontrado", "La unidad no existe");
        validar(d.descripcion, d.fotos);
        const prioridad = d.prioridad ?? "media";
        if (!PRIORIDADES.includes(prioridad)) throw err("datos_invalidos", "Prioridad no válida");
        const id = crypto.randomUUID(), ahora = p.ahora();
        await c.incidencias.insertOne({
          _id: id, unidadId: u._id, propietarioId: u.propietarioId, descripcion: d.descripcion.trim(), prioridad, estado: "abierta",
          fotos: [...(d.fotos ?? [])], fecha: p.hoy(), resueltaEn: null, creadoEn: ahora, actualizadoEn: ahora,
        });
        await bitacora(c, q, "incident_created", u._id, minutos, { incidencia_id: id, prioridad, fotos: d.fotos?.length ?? 0 });
        return id;
      });
    },
    async actualizar(q, id, d: CambioIncidencia, minutos = null) {
      await p.enTransaccion(async (c) => {
        const i = await c.incidencias.findOne({ _id: id });
        if (!i) throw err("no_encontrado", "La incidencia no existe");
        validar(d.descripcion, d.fotos);
        if (!d.prioridad || !d.estado || !PRIORIDADES.includes(d.prioridad) || !ESTADOS.includes(d.estado)) throw err("datos_invalidos", "Indica prioridad y estado");
        await c.incidencias.replaceOne({ _id: id }, {
          ...i, descripcion: d.descripcion.trim(), prioridad: d.prioridad, estado: d.estado, fotos: d.fotos ? [...d.fotos] : i.fotos,
          resueltaEn: resuelta(d.estado, i.resueltaEn), actualizadoEn: p.ahora(),
        });
        await bitacora(c, q, "incident_updated", i.unidadId, minutos, {
          incidencia_id: id, estado_antes: i.estado, estado_despues: d.estado, prioridad_antes: i.prioridad, prioridad_despues: d.prioridad,
        });
      });
    },
    async eliminar(q, id, minutos = null) {
      await p.enTransaccion(async (c) => {
        const i = await c.incidencias.findOne({ _id: id });
        if (!i) throw err("no_encontrado", "La incidencia no existe");
        await c.incidencias.deleteOne({ _id: id });
        await bitacora(c, q, "incident_deleted", i.unidadId, minutos, { incidencia_id: id });
      });
    },
  };
}
