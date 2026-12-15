import { calcularEvaluacion, evaluacionAJson, REGLAS_POR_DEFECTO, type ReglasColocacion } from "@/domain/evaluacion-aplicante";
import { leerEvaluacion, TIPOS_DOCUMENTO, type DocumentoAplicante } from "@/domain/colocacion";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import type { ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionLike } from "./mongo";
import type { DocContrato, DocInquilino, DocUnidad } from "./cluster-transformar";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora } from "./pagos-mongo";
import { aCentavos, deCentavos, type DocConfiguracion } from "./transformar";
import {
  CAMPOS_APLICANTE, MINUTOS_COLOCACION, type Aplicante, type DatosAplicante, type EntradaAplicante, type RepoColocacion,
} from "./colocacion-tipos";

export type DocAplicante = {
  _id: string; unidadId: string; etapa: Aplicante["etapa"]; nombre: string; telefono: string | null; email: string | null; rentaPropuestaCentavos: number | null;
  ingresoMensualCentavos: number | null; ingresoVerificado: boolean; empleador: string | null; antiguedadMeses: number | null; buroResultado: Aplicante["buroResultado"];
  referencias: Record<string, unknown>[]; documentos: { tipo: string; path: string; nombre: string; subidoEn: string }[]; notas: string | null;
  decididoPor: string | null; decididoEn: string | null; decisionMotivo: string | null; evaluacionAlDecidir: { reglas: unknown[]; cumple_todo: boolean } | null;
  inquilinoId: string | null; contratoId: string | null; creadoEn: string; actualizadoEn: string;
};
export type ColeccionesColocacion = {
  aplicantes: ColeccionEscritura<DocAplicante>; unidades: ColeccionEscritura<DocUnidad>; inquilinos: ColeccionEscritura<DocInquilino>;
  contratos: ColeccionEscritura<DocContrato>; configuracion: ColeccionLike<DocConfiguracion>; accionesLog: Pick<ColeccionEscritura<DocBitacora>, "insertOne">;
};
export type PuertosColocacion = { enTransaccion<T>(fn: (c: ColeccionesColocacion) => Promise<T>): Promise<T>; lectura: ColeccionesColocacion; ahora(): string };

export { INDICES_COLOCACION } from "./operaciones-indices";

const err = (c: ConstructorParameters<typeof ErrorNegocio>[0], m: string) => new ErrorNegocio(c, m);
const solo = (q: Ejecutor, que: string) => { if (q.tipo !== "usuario") throw err("solo_humano", `Solo una persona puede ${que}`); };
const limpio = (s: unknown) => (typeof s === "string" && s.trim() !== "" ? s.trim() : null);
const PREVIAS = ["prospecto", "documentos", "evaluacion"];
const BUROS = ["sin_historial", "sin_atrasos", "atrasos_leves", "atrasos_graves"];

export const aplicanteDeDoc = (d: DocAplicante): Aplicante => ({
  id: d._id, unidadId: d.unidadId, etapa: d.etapa, nombre: d.nombre, telefono: d.telefono, email: d.email,
  rentaPropuesta: d.rentaPropuestaCentavos == null ? null : deCentavos(d.rentaPropuestaCentavos),
  ingresoMensualDeclarado: d.ingresoMensualCentavos == null ? null : deCentavos(d.ingresoMensualCentavos), ingresoVerificado: d.ingresoVerificado, empleador: d.empleador,
  antiguedadMeses: d.antiguedadMeses, buroResultado: d.buroResultado, referencias: d.referencias,
  documentos: d.documentos.map((x): DocumentoAplicante => ({ tipo: x.tipo, path: x.path, nombre: x.nombre, subidoAt: x.subidoEn })), notas: d.notas,
  decididoPor: d.decididoPor, decididoEn: d.decididoEn, decisionMotivo: d.decisionMotivo, evaluacionAlDecidir: leerEvaluacion(d.evaluacionAlDecidir),
  inquilinoId: d.inquilinoId, contratoId: d.contratoId,
});
const evaluable = (d: DocAplicante) => ({
  rentaPropuesta: d.rentaPropuestaCentavos == null ? null : deCentavos(d.rentaPropuestaCentavos),
  ingresoMensualDeclarado: d.ingresoMensualCentavos == null ? null : deCentavos(d.ingresoMensualCentavos),
  ingresoVerificado: d.ingresoVerificado, buroResultado: d.buroResultado, referencias: d.referencias, antiguedadMeses: d.antiguedadMeses,
});

export function repositorioColocacionMongo(p: PuertosColocacion): RepoColocacion {
  const soloAdmin = (a: Actor) => a.rol === "admin";
  async function reglas(c: { configuracion: ColeccionLike<DocConfiguracion> }): Promise<ReglasColocacion> {
    return (await c.configuracion.findOne({ _id: "global" }))?.colocacion ?? REGLAS_POR_DEFECTO;
  }
  const log = (c: ColeccionesColocacion, q: Ejecutor, tipo: keyof typeof MINUTOS_COLOCACION, unidadId: string, contratoId: string | null, aprobadoPor: string | null, payload: Record<string, unknown>) =>
    c.accionesLog.insertOne({ _id: crypto.randomUUID(), tipo, actorTipo: q.tipo, actorId: q.id, unidadId, contratoId, minutos: MINUTOS_COLOCACION[tipo], aprobadoPor, payload, creadoEn: p.ahora() });
  async function aplicante(c: ColeccionesColocacion, id: string) {
    const a = await c.aplicantes.findOne({ _id: id });
    if (!a) throw err("no_encontrado", "El aplicante no existe");
    return a;
  }
  const guardar = (c: ColeccionesColocacion, a: DocAplicante) => c.aplicantes.replaceOne({ _id: a._id }, { ...a, actualizadoEn: p.ahora() });
  const invalido = () => err("datos_invalidos", "Algún dato del aplicante no es válido (revisa montos, buró, correo y referencias)");

  return {
    async listar(a, filtro) {
      if (!soloAdmin(a)) return [];
      const f: Record<string, unknown> = {};
      if (filtro?.unidadId) f.unidadId = filtro.unidadId;
      if (filtro?.etapa) f.etapa = filtro.etapa;
      return (await p.lectura.aplicantes.find(f).toArray()).sort((x, y) => y.creadoEn.localeCompare(x.creadoEn) || x._id.localeCompare(y._id)).map(aplicanteDeDoc);
    },
    async obtener(a, id) {
      if (!soloAdmin(a)) return null;
      const d = await p.lectura.aplicantes.findOne({ _id: id });
      return d ? aplicanteDeDoc(d) : null;
    },
    async evaluar(a, id) {
      if (!soloAdmin(a)) throw err("solo_humano", "Solo una persona administradora puede ver la evaluación");
      const d = await p.lectura.aplicantes.findOne({ _id: id });
      if (!d) throw err("no_encontrado", "El aplicante no existe");
      return calcularEvaluacion(evaluable(d), await reglas(p.lectura));
    },

    async fijarColocacion(q, unidadId, activa) {
      solo(q, "cambiar el estado de colocación");
      await p.enTransaccion(async (c) => {
        const u = await c.unidades.findOne({ _id: unidadId });
        if (!u) throw err("no_encontrado", "La unidad no existe");
        if (activa) {
          if (u.estado === "en_colocacion") return;
          if (u.estado !== "vacia") throw err("datos_invalidos", "Solo una unidad vacía puede pasar a colocación");
          await c.unidades.replaceOne({ _id: unidadId }, { ...u, estado: "en_colocacion" });
          await log(c, q, "placement_started", unidadId, null, null, {});
        } else {
          if (u.estado !== "en_colocacion") return;
          if ((await c.aplicantes.find({ unidadId, etapa: "contrato" }).toArray()).length) throw err("datos_invalidos", "Hay un aplicante con contrato en curso; ciérralo antes de terminar la colocación");
          await c.unidades.replaceOne({ _id: unidadId }, { ...u, estado: "vacia" });
          await log(c, q, "placement_stopped", unidadId, null, null, {});
        }
      });
    },

    async crear(q, d: EntradaAplicante) {
      solo(q, "registrar aplicantes");
      return p.enTransaccion(async (c) => {
        const u = await c.unidades.findOne({ _id: d.unidadId });
        if (!u) throw err("no_encontrado", "La unidad no existe");
        if (u.estado !== "vacia" && u.estado !== "en_colocacion") throw err("datos_invalidos", "Solo se registran aplicantes en unidades vacías o en colocación");
        const nombre = limpio(d.nombre);
        if (!nombre) throw err("datos_invalidos", "Falta el nombre del aplicante");
        if (nombre.length > 150 || (d.telefono ?? "").length > 30 || (d.email ?? "").length > 150 || (d.rentaPropuesta != null && !(d.rentaPropuesta > 0))) throw invalido();
        if (u.estado === "vacia") {
          await c.unidades.replaceOne({ _id: u._id }, { ...u, estado: "en_colocacion" });
          await log(c, q, "placement_started", u._id, null, null, {});
        }
        const id = crypto.randomUUID(), ahora = p.ahora();
        await c.aplicantes.insertOne({
          _id: id, unidadId: u._id, etapa: "prospecto", nombre, telefono: limpio(d.telefono), email: limpio(d.email)?.toLowerCase() ?? null,
          rentaPropuestaCentavos: d.rentaPropuesta == null ? null : aCentavos(d.rentaPropuesta), ingresoMensualCentavos: null, ingresoVerificado: false, empleador: null,
          antiguedadMeses: null, buroResultado: null, referencias: [], documentos: [], notas: null, decididoPor: null, decididoEn: null, decisionMotivo: null,
          evaluacionAlDecidir: null, inquilinoId: null, contratoId: null, creadoEn: ahora, actualizadoEn: ahora,
        });
        await log(c, q, "applicant_created", u._id, null, null, { applicant_id: id });
        return id;
      });
    },

    async actualizar(q, id, datos: DatosAplicante) {
      solo(q, "editar aplicantes");
      if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw err("datos_invalidos", "Datos inválidos");
      for (const k of Object.keys(datos)) if (!(CAMPOS_APLICANTE as readonly string[]).includes(k)) throw err("datos_invalidos", `El campo ${k} no se puede capturar`);
      await p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        if (!PREVIAS.includes(a.etapa)) throw err("datos_invalidos", "El aplicante ya tiene una decisión; sus datos no se pueden cambiar");
        const n = { ...a };
        const tiene = (k: keyof DatosAplicante) => k in datos;
        const num = (v: unknown) => { if (v == null || v === "") return null; const x = Number(v); if (!Number.isFinite(x)) throw invalido(); return x; };
        if (tiene("nombre")) { n.nombre = (datos.nombre ?? "").trim(); if (n.nombre.length < 1 || n.nombre.length > 150) throw invalido(); }
        if (tiene("telefono")) { n.telefono = limpio(datos.telefono); if ((n.telefono ?? "").length > 30) throw invalido(); }
        if (tiene("email")) { n.email = limpio(datos.email)?.toLowerCase() ?? null; if ((n.email ?? "").length > 150) throw invalido(); }
        if (tiene("renta_propuesta")) { const x = num(datos.renta_propuesta); if (x != null && !(x > 0)) throw invalido(); n.rentaPropuestaCentavos = x == null ? null : aCentavos(x); }
        if (tiene("ingreso_mensual_declarado")) { const x = num(datos.ingreso_mensual_declarado); if (x != null && x < 0) throw invalido(); n.ingresoMensualCentavos = x == null ? null : aCentavos(x); }
        if (tiene("ingreso_verificado")) n.ingresoVerificado = datos.ingreso_verificado === true;
        if (tiene("empleador")) { n.empleador = limpio(datos.empleador); if ((n.empleador ?? "").length > 150) throw invalido(); }
        if (tiene("antiguedad_meses")) { const x = num(datos.antiguedad_meses); if (x != null && (!Number.isInteger(x) || x < 0 || x > 1200)) throw invalido(); n.antiguedadMeses = x; }
        if (tiene("buro_resultado")) { const b = datos.buro_resultado ? String(datos.buro_resultado) : null; if (b && !BUROS.includes(b)) throw invalido(); n.buroResultado = b as Aplicante["buroResultado"]; }
        if (tiene("referencias")) { const r = datos.referencias ?? []; if (!Array.isArray(r) || r.length > 10) throw invalido(); n.referencias = r; }
        if (tiene("notas")) { n.notas = limpio(datos.notas); if ((n.notas ?? "").length > 2000) throw invalido(); }
        if (n.ingresoVerificado && n.ingresoMensualCentavos == null) throw invalido();
        await guardar(c, n);
        await log(c, q, "applicant_updated", a.unidadId, null, null, { applicant_id: id, campos: Object.keys(datos) });
      });
    },

    async moverEtapa(q, id, etapa) {
      solo(q, "mover aplicantes de etapa");
      if (!PREVIAS.includes(etapa)) throw err("datos_invalidos", "La etapa solo puede ser prospecto, documentos o evaluación; aprobar o rechazar es una decisión");
      await p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        if (!PREVIAS.includes(a.etapa)) throw err("datos_invalidos", "El aplicante ya tiene una decisión");
        if (a.etapa === etapa) return;
        await guardar(c, { ...a, etapa });
        await log(c, q, "applicant_stage_changed", a.unidadId, null, null, { applicant_id: id, de: a.etapa, a: etapa });
      });
    },

    async agregarDocumento(q, id, d) {
      solo(q, "adjuntar documentos");
      if (!d.tipo || !(TIPOS_DOCUMENTO as readonly string[]).includes(d.tipo)) throw err("datos_invalidos", "Tipo de documento no válido");
      await p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        const prefijo = `aplicantes/${id}/`;
        if (!d.path || !d.path.startsWith(prefijo) || d.path.length > 300) throw err("datos_invalidos", "La ruta del archivo no corresponde a este aplicante");
        if (a.documentos.length >= 30) throw err("datos_invalidos", "Demasiados documentos para este aplicante");
        const nombre = (limpio(d.nombre) ?? "archivo").slice(0, 120);
        await guardar(c, { ...a, documentos: [...a.documentos, { tipo: d.tipo, path: d.path, nombre, subidoEn: p.ahora() }] });
        await log(c, q, "applicant_document_added", a.unidadId, null, null, { applicant_id: id, tipo: d.tipo });
      });
    },
    async quitarDocumento(q, id, path) {
      solo(q, "quitar documentos");
      return p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        const doc = a.documentos.find((x) => x.path === path);
        if (!doc) return null;
        await guardar(c, { ...a, documentos: a.documentos.filter((x) => x.path !== path) });
        await log(c, q, "applicant_document_removed", a.unidadId, null, null, { applicant_id: id, tipo: doc.tipo });
        return path;
      });
    },

    async decidir(q, id, decision, motivo = null) {
      solo(q, "aprobar o rechazar un aplicante");
      if (decision !== "aprobado" && decision !== "rechazado") throw err("datos_invalidos", "La decisión debe ser aprobado o rechazado");
      await p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        if (a.etapa !== "evaluacion") throw err("datos_invalidos", "El aplicante debe estar en la etapa de evaluación para decidir");
        const ev = calcularEvaluacion(evaluable(a), await reglas(c));
        const m = limpio(motivo)?.slice(0, 500) ?? null;
        if (decision === "rechazado" && !m) throw err("datos_invalidos", "Indica el motivo del rechazo");
        if (decision === "aprobado" && !ev.cumpleTodo && !m) throw err("datos_invalidos", "El aplicante no cumple todas las reglas; escribe por qué se aprueba de todos modos");
        await guardar(c, { ...a, etapa: decision, decididoPor: q.id, decididoEn: p.ahora(), decisionMotivo: m, evaluacionAlDecidir: evaluacionAJson(ev) });
        await log(c, q, decision === "aprobado" ? "applicant_approved" : "applicant_rejected", a.unidadId, null, q.id, { applicant_id: id, motivo: m, cumple_todo: ev.cumpleTodo, reglas: ev.reglas });
      });
    },

    async convertirAContrato(q, id, d) {
      solo(q, "pasar un aplicante a contrato");
      return p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        if (a.etapa !== "aprobado") throw err("datos_invalidos", "Solo un aplicante aprobado puede pasar a contrato");
        const u = await c.unidades.findOne({ _id: a.unidadId });
        if (!u) throw err("no_encontrado", "La unidad no existe");
        if (u.estado !== "en_colocacion" && u.estado !== "vacia") throw err("datos_invalidos", "La unidad debe estar en colocación (o vacía) para firmar contrato");
        if ((await c.contratos.find({ unidadId: a.unidadId, estado: "activo" }).toArray()).length) throw err("datos_invalidos", "La unidad ya tiene un contrato activo");
        if ((await c.aplicantes.find({ unidadId: a.unidadId, etapa: "contrato" }).toArray()).length) throw err("datos_invalidos", "Ya hay un aplicante con contrato en curso en esta unidad");
        if (!(d.renta > 0)) throw err("datos_invalidos", "La renta debe ser mayor a cero");
        if (d.deposito == null || d.deposito < 0) throw err("datos_invalidos", "El depósito no puede ser negativo");
        if (!Number.isInteger(d.diaPago) || d.diaPago < 1 || d.diaPago > 28) throw err("datos_invalidos", "El día de pago debe estar entre 1 y 28");
        if (!d.fechaInicio || !d.fechaFin || d.fechaFin <= d.fechaInicio) throw err("datos_invalidos", "La fecha de fin debe ser posterior a la de inicio");

        const inquilinoId = crypto.randomUUID(), contratoId = crypto.randomUUID();
        await c.inquilinos.insertOne({
          _id: inquilinoId, nombre: a.nombre, telefono: a.telefono, email: a.email, avalTexto: null, avalArchivo: null,
          perfil: { ingresoMensualCentavos: a.ingresoMensualCentavos, ingresoVerificado: a.ingresoVerificado, empleador: a.empleador, antiguedadMeses: a.antiguedadMeses, buroResultado: a.buroResultado, referencias: a.referencias },
        });
        await c.contratos.insertOne({
          _id: contratoId, propietarioId: u.propietarioId, unidadId: a.unidadId, inquilinoId, rentaCentavos: aCentavos(d.renta), depositoCentavos: aCentavos(d.deposito),
          diaPago: d.diaPago, fechaInicio: d.fechaInicio, fechaFin: d.fechaFin, archivoPdf: null, estado: "borrador",
          garantia: { tiene: false, pct: null, topeMeses: null, proveedor: null, polizaNumero: null, polizaVigencia: null }, clabe: { referencia: null, proveedor: null },
        });
        if (u.estado === "vacia") await c.unidades.replaceOne({ _id: u._id }, { ...u, estado: "en_colocacion" });
        await guardar(c, { ...a, etapa: "contrato", inquilinoId, contratoId });
        await log(c, q, "applicant_converted", a.unidadId, contratoId, q.id, { applicant_id: id, inquilino_id: inquilinoId, contrato_id: contratoId });
        return { inquilinoId, contratoId };
      });
    },

    async marcarEntregado(q, id) {
      solo(q, "registrar la entrega");
      await p.enTransaccion(async (c) => {
        const a = await aplicante(c, id);
        if (a.etapa !== "contrato") throw err("datos_invalidos", "Solo se entrega la unidad a un aplicante con contrato");
        const co = a.contratoId ? await c.contratos.findOne({ _id: a.contratoId }) : null;
        if (!co || co.estado !== "activo") throw err("datos_invalidos", "Activa el contrato antes de registrar la entrega");
        await guardar(c, { ...a, etapa: "entregado" });
        await log(c, q, "applicant_delivered", a.unidadId, a.contratoId, null, { applicant_id: id });
      });
    },
  };
}
