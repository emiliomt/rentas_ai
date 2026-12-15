import { telefonoWhatsApp } from "@/domain/recordatorios";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import { filtroDeAlcance2, type ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionLike } from "./mongo";
import type { DocContrato } from "./cluster-transformar";
import type { DocCargo } from "./cargos-mongo";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora } from "./pagos-mongo";
import { MINUTOS_MSG, type EntradaMensaje, type EstadoMensaje, type Mensaje, type MensajeParaEnviar, type RepoMensajes } from "./mensajes-tipos";

export type DocMensaje = {
  _id: string; canal: "whatsapp"; destinatario: string; destinatarioNombre: string | null; plantilla: string; variables: Record<string, unknown>; cuerpo: string;
  estado: EstadoMensaje; creadoPor: "agent" | "human"; creadoPorId: string; aprobadoPor: string | null; aprobadoEn: string | null; enviadoEn: string | null;
  contratoId: string | null; cargoId: string | null; dedupeKey: string | null; proveedor: string | null; proveedorMsgId: string | null; error: string | null;
  intentos: number; envioIniciadoEn: string | null; motivoDescarte: string | null; creadoEn: string;
};
export type ColeccionesMsg = {
  mensajes: ColeccionEscritura<DocMensaje>; cargos: ColeccionLike<DocCargo>; contratos: ColeccionLike<DocContrato>; accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosMsg = { enTransaccion<T>(fn: (c: ColeccionesMsg) => Promise<T>): Promise<T>; lectura: ColeccionesMsg; ahora(): string };

export { INDICES_MENSAJES } from "./operaciones-indices";

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const esPersona = (q: Ejecutor) => q.tipo === "usuario";
const solo = (q: Ejecutor, que: string) => { if (!esPersona(q)) throw err("solo_humano", `Solo una persona puede ${que}`); };
const DIEZ_MIN = 10 * 60 * 1000;
const recorta = (s: string | null | undefined, n: number) => { const t = (s ?? "").trim(); return t === "" ? null : t.slice(0, n); };
const tipoActor = (q: Ejecutor): "agent" | "human" => (esPersona(q) ? "human" : "agent");

export const mensajeDeDoc = (d: DocMensaje): Mensaje => ({
  id: d._id, canal: d.canal, destinatario: d.destinatario, destinatarioNombre: d.destinatarioNombre, plantilla: d.plantilla, variables: d.variables, cuerpo: d.cuerpo,
  estado: d.estado, creadoPor: d.creadoPor, creadoPorId: d.creadoPorId, aprobadoPor: d.aprobadoPor, aprobadoEn: d.aprobadoEn, enviadoEn: d.enviadoEn,
  contratoId: d.contratoId, cargoId: d.cargoId, dedupeKey: d.dedupeKey, proveedor: d.proveedor, proveedorMsgId: d.proveedorMsgId, error: d.error,
  intentos: d.intentos, motivoDescarte: d.motivoDescarte, creadoEn: d.creadoEn,
});

export function repositorioMensajesMongo(p: PuertosMsg): RepoMensajes {
  const log = (c: ColeccionesMsg, q: Ejecutor, tipo: keyof typeof MINUTOS_MSG, contratoId: string | null, minutos: number | null | undefined, aprobadoPor: string | null, payload: Record<string, unknown>, unidadId: string | null = null) => {
    if (minutos != null && minutos < 0) throw err("datos_invalidos", "Los minutos no pueden ser negativos");
    return c.accionesLog.insertOne({
      _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId, contratoId, minutos: minutos ?? MINUTOS_MSG[tipo], aprobadoPor, payload, creadoEn: p.ahora(),
    });
  };
  const obtenerDoc = async (c: ColeccionesMsg, id: string) => { const m = await c.mensajes.findOne({ _id: id }); if (!m) throw err("no_encontrado", "El mensaje no existe"); return m; };

  async function encolarUnaVez(q: Ejecutor, d: EntradaMensaje, minutos: number | null | undefined): Promise<string> {
    return p.enTransaccion(async (c) => {
      const tel = telefonoWhatsApp(d.destinatario);
      if (!tel) throw err("datos_invalidos", "El teléfono del destinatario no es válido");
      if (!d.plantilla || !/^[a-z][a-z0-9_]{2,39}$/.test(d.plantilla)) throw err("datos_invalidos", "Plantilla no válida");
      if (!d.cuerpo || d.cuerpo.trim().length === 0 || d.cuerpo.length > 4000) throw err("datos_invalidos", "El mensaje debe tener entre 1 y 4000 caracteres");
      const vars = d.variables ?? {};
      if (typeof vars !== "object" || Array.isArray(vars) || vars === null) throw err("datos_invalidos", "Las variables deben ser un objeto JSON");
      if (d.dedupeKey && d.dedupeKey.length > 200) throw err("datos_invalidos", "La llave de idempotencia es demasiado larga");
      let contratoId = d.contratoId ?? null, cargoId = d.cargoId ?? null, unidadId: string | null = null;
      if (cargoId) {
        const ca = await c.cargos.findOne({ _id: cargoId });
        if (!ca) throw err("no_encontrado", "El cargo no existe");
        contratoId = ca.contratoId; unidadId = ca.unidadId;
      } else if (contratoId) {
        const co = await c.contratos.findOne({ _id: contratoId });
        if (!co) throw err("no_encontrado", "El contrato no existe");
        unidadId = co.unidadId;
      }
      // Idempotente: el mismo dedupeKey devuelve el borrador que ya existe.
      if (d.dedupeKey) { const previo = await c.mensajes.findOne({ dedupeKey: d.dedupeKey }); if (previo) return previo._id; }
      const id = crypto.randomUUID();
      await c.mensajes.insertOne({
        _id: id, canal: "whatsapp", destinatario: tel, destinatarioNombre: recorta(d.destinatarioNombre, 120), plantilla: d.plantilla, variables: vars, cuerpo: d.cuerpo.trim(),
        estado: "borrador", creadoPor: tipoActor(q), creadoPorId: q.id ?? "desconocido", aprobadoPor: null, aprobadoEn: null, enviadoEn: null, contratoId, cargoId, dedupeKey: d.dedupeKey ?? null,
        proveedor: null, proveedorMsgId: null, error: null, intentos: 0, envioIniciadoEn: null, motivoDescarte: null, creadoEn: p.ahora(),
      });
      await log(c, q, "message_queued", contratoId, minutos, null, { message_id: id, plantilla: d.plantilla, cargo_id: cargoId }, unidadId);
      return id;
    });
  }

  return {
    async listar(a: Actor, filtro) {
      if (a.rol !== "admin") return [];
      const f: Record<string, unknown> = {};
      if (filtro?.estado) f.estado = filtro.estado;
      return (await p.lectura.mensajes.find(f).toArray()).sort((x, y) => y.creadoEn.localeCompare(x.creadoEn) || x._id.localeCompare(y._id)).map(mensajeDeDoc);
    },
    async obtener(a, id) {
      if (a.rol !== "admin") return null;
      const m = await p.lectura.mensajes.findOne({ _id: id });
      return m ? mensajeDeDoc(m) : null;
    },
    async encolar(q, d, minutos = null) {
      try { return await encolarUnaVez(q, d, minutos); } catch (e) {
        // Carrera entre dos inserciones con el mismo dedupeKey: una clave duplicada aborta la transacción; se reintenta y devuelve la existente.
        if ((e as { code?: number }).code === 11000 && d.dedupeKey) return encolarUnaVez(q, d, minutos);
        throw e;
      }
    },
    async aprobar(q, ids) {
      solo(q, "aprobar mensajes");
      if (!ids || ids.length === 0 || ids.length > 200) throw err("datos_invalidos", "Selecciona entre 1 y 200 mensajes");
      return p.enTransaccion(async (c) => {
        let n = 0;
        for (const id of new Set(ids)) {
          const m = await c.mensajes.findOne({ _id: id });
          if (!m || m.estado !== "borrador") continue;
          await c.mensajes.replaceOne({ _id: id }, { ...m, estado: "aprobado", aprobadoPor: q.id, aprobadoEn: p.ahora() });
          await log(c, q, "message_approved", m.contratoId, null, q.id, { message_id: id, plantilla: m.plantilla });
          n++;
        }
        return n;
      });
    },
    async descartar(q, id, motivo = null) {
      solo(q, "descartar mensajes");
      await p.enTransaccion(async (c) => {
        const m = await obtenerDoc(c, id);
        if (!["borrador", "aprobado", "fallido"].includes(m.estado)) throw err("datos_invalidos", "Este mensaje ya no se puede descartar");
        await c.mensajes.replaceOne({ _id: id }, { ...m, estado: "descartado", motivoDescarte: recorta(motivo, 300) });
        await log(c, q, "message_discarded", m.contratoId, null, null, { message_id: id, motivo: (motivo ?? "").slice(0, 300) });
      });
    },
    async reintentar(q, id) {
      solo(q, "reintentar un envío");
      await p.enTransaccion(async (c) => {
        const m = await obtenerDoc(c, id);
        if (m.estado !== "fallido") throw err("datos_invalidos", "Solo se reintentan los mensajes fallidos");
        await c.mensajes.replaceOne({ _id: id }, { ...m, estado: "aprobado", error: null, envioIniciadoEn: null });
        await log(c, q, "message_retry", m.contratoId, null, q.id, { message_id: id });
      });
    },
    async marcarEnviadoManual(q, id) {
      solo(q, "marcar un envío manual");
      await p.enTransaccion(async (c) => {
        const m = await obtenerDoc(c, id);
        if (!["borrador", "aprobado", "fallido"].includes(m.estado)) throw err("datos_invalidos", "Este mensaje ya no se puede marcar como enviado");
        const ahora = p.ahora();
        await c.mensajes.replaceOne({ _id: id }, {
          ...m, estado: "enviado", enviadoEn: ahora, proveedor: "manual", error: null, envioIniciadoEn: null, aprobadoPor: m.aprobadoPor ?? q.id, aprobadoEn: m.aprobadoEn ?? ahora,
        });
        await log(c, q, "message_sent", m.contratoId, null, q.id, { message_id: id, proveedor: "manual" });
      });
    },
    async comenzarEnvio(id): Promise<MensajeParaEnviar | null> {
      return p.enTransaccion(async (c) => {
        const m = await c.mensajes.findOne({ _id: id });
        if (!m || m.estado !== "aprobado") return null;
        if (m.envioIniciadoEn && Date.parse(m.envioIniciadoEn) >= Date.parse(p.ahora()) - DIEZ_MIN) return null;
        // El reemplazo condicional dentro de la transacción hace chocar a dos envíos simultáneos (conflicto de escritura → reintento → ya reservado).
        await c.mensajes.replaceOne({ _id: id }, { ...m, envioIniciadoEn: p.ahora(), intentos: m.intentos + 1 });
        return { id: m._id, canal: m.canal, destinatario: m.destinatario, plantilla: m.plantilla, variables: m.variables, cuerpo: m.cuerpo, cargoId: m.cargoId, contratoId: m.contratoId };
      });
    },
    async marcarEnviado(sistema, id, proveedor, proveedorMsgId = null) {
      await p.enTransaccion(async (c) => {
        const m = await c.mensajes.findOne({ _id: id });
        if (!m || m.estado !== "aprobado") throw err("datos_invalidos", "El mensaje no está pendiente de envío");
        await c.mensajes.replaceOne({ _id: id }, { ...m, estado: "enviado", enviadoEn: p.ahora(), proveedor: proveedor.slice(0, 40), proveedorMsgId: proveedorMsgId ? proveedorMsgId.slice(0, 200) : null, error: null, envioIniciadoEn: null });
        await log(c, sistema, "message_sent", m.contratoId, null, m.aprobadoPor, { message_id: id, proveedor, plantilla: m.plantilla });
      });
    },
    async marcarFallido(sistema, id, error) {
      await p.enTransaccion(async (c) => {
        const m = await c.mensajes.findOne({ _id: id });
        if (!m || m.estado !== "aprobado") throw err("datos_invalidos", "El mensaje no está pendiente de envío");
        await c.mensajes.replaceOne({ _id: id }, { ...m, estado: "fallido", error: (error.trim() || "Error desconocido").slice(0, 500), envioIniciadoEn: null });
        await log(c, sistema, "message_failed", m.contratoId, null, m.aprobadoPor, { message_id: id, error: error.slice(0, 200) });
      });
    },
  };
}
