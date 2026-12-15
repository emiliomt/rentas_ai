import { aCentavos } from "./transformar.ts";
import type { DocIncidencia } from "./incidencias-mongo.ts";
import type { DocMensaje } from "./mensajes-mongo.ts";
import type { DocAplicante } from "./colocacion-mongo.ts";
import type { DocBitacora } from "./pagos-mongo.ts";
import type { DocRecordatorio } from "./recordatorios-mongo.ts";

export type FilaIncidencia = {
  id: string; unidad_id: string; descripcion: string; prioridad: string; estado: string; fotos: string[] | null; fecha: string; resuelta_en: string | null; created_at: string; updated_at: string;
};
export type FilaMensaje = {
  id: string; canal: string; destinatario: string; destinatario_nombre: string | null; plantilla: string; variables: Record<string, unknown>; cuerpo: string; estado: string;
  creado_por: string; creado_por_id: string; aprobado_por: string | null; aprobado_at: string | null; enviado_at: string | null; contract_id: string | null; cargo_id: string | null;
  dedupe_key: string | null; proveedor: string | null; proveedor_msg_id: string | null; error: string | null; intentos: number; envio_iniciado_at: string | null;
  motivo_descarte: string | null; created_at: string;
};
export type FilaAplicante = {
  id: string; unidad_id: string; etapa: string; nombre: string; telefono: string | null; email: string | null; renta_propuesta: number | string | null;
  ingreso_mensual_declarado: number | string | null; ingreso_verificado: boolean; empleador: string | null; antiguedad_meses: number | null; buro_resultado: string | null;
  referencias: Record<string, unknown>[] | null; documentos: { tipo: string; path: string; nombre?: string; subido_at?: string }[] | null; notas: string | null;
  decidido_por: string | null; decidido_at: string | null; decision_motivo: string | null; evaluacion_al_decidir: { reglas: unknown[]; cumple_todo: boolean } | null;
  inquilino_id: string | null; contrato_id: string | null; created_at: string; updated_at: string;
};

/** `propietarioId` se desnormaliza (unidad → propiedad → propietario): reemplaza a RLS. */
export const docDeIncidenciaFila = (f: FilaIncidencia, propietarioId: string): DocIncidencia => ({
  _id: f.id, unidadId: f.unidad_id, propietarioId, descripcion: f.descripcion, prioridad: f.prioridad as DocIncidencia["prioridad"], estado: f.estado as DocIncidencia["estado"],
  fotos: f.fotos ?? [], fecha: f.fecha, resueltaEn: f.resuelta_en, creadoEn: f.created_at, actualizadoEn: f.updated_at,
});
export const docDeMensajeFila = (f: FilaMensaje): DocMensaje => ({
  _id: f.id, canal: "whatsapp", destinatario: f.destinatario, destinatarioNombre: f.destinatario_nombre, plantilla: f.plantilla, variables: f.variables, cuerpo: f.cuerpo,
  estado: f.estado as DocMensaje["estado"], creadoPor: f.creado_por as DocMensaje["creadoPor"], creadoPorId: f.creado_por_id, aprobadoPor: f.aprobado_por, aprobadoEn: f.aprobado_at,
  enviadoEn: f.enviado_at, contratoId: f.contract_id, cargoId: f.cargo_id, dedupeKey: f.dedupe_key, proveedor: f.proveedor, proveedorMsgId: f.proveedor_msg_id, error: f.error,
  intentos: f.intentos, envioIniciadoEn: f.envio_iniciado_at, motivoDescarte: f.motivo_descarte, creadoEn: f.created_at,
});
export const docDeAplicanteFila = (f: FilaAplicante): DocAplicante => ({
  _id: f.id, unidadId: f.unidad_id, etapa: f.etapa as DocAplicante["etapa"], nombre: f.nombre, telefono: f.telefono, email: f.email,
  rentaPropuestaCentavos: f.renta_propuesta == null ? null : aCentavos(f.renta_propuesta), ingresoMensualCentavos: f.ingreso_mensual_declarado == null ? null : aCentavos(f.ingreso_mensual_declarado),
  ingresoVerificado: f.ingreso_verificado, empleador: f.empleador, antiguedadMeses: f.antiguedad_meses, buroResultado: f.buro_resultado as DocAplicante["buroResultado"],
  referencias: f.referencias ?? [], documentos: (f.documentos ?? []).map((d) => ({ tipo: d.tipo, path: d.path, nombre: d.nombre ?? "archivo", subidoEn: d.subido_at ?? "" })), notas: f.notas,
  decididoPor: f.decidido_por, decididoEn: f.decidido_at, decisionMotivo: f.decision_motivo, evaluacionAlDecidir: f.evaluacion_al_decidir,
  inquilinoId: f.inquilino_id, contratoId: f.contrato_id, creadoEn: f.created_at, actualizadoEn: f.updated_at,
});

export type FilaAccion = {
  id: string; unit_id: string | null; contract_id: string | null; actor_type: "human" | "agent"; actor_id: string; action_type: string; minutes: number | string;
  approved_by: string | null; payload: Record<string, unknown>; created_at: string;
};
export type FilaRecordatorio = { cargo_id: string; tipo: string; fecha: string; marcado_enviado_en: string | null; por: string | null };

/** Postgres solo distingue humano/agente; el sistema (`system:*`) se reconoce por su id y pasa a `cron`. */
export const docDeAccionFila = (f: FilaAccion): DocBitacora => ({
  _id: f.id, tipo: f.action_type, actorTipo: f.actor_type === "human" ? "usuario" : f.actor_id.startsWith("system:") ? "cron" : "agente", actorId: f.actor_id,
  unidadId: f.unit_id, contratoId: f.contract_id, minutos: Number(f.minutes), aprobadoPor: f.approved_by, payload: f.payload, creadoEn: f.created_at,
});
export const docDeRecordatorioFila = (f: FilaRecordatorio): DocRecordatorio => ({
  _id: `${f.cargo_id}:${f.tipo}:${f.fecha}`, cargoId: f.cargo_id, tipo: f.tipo as DocRecordatorio["tipo"], fecha: f.fecha, marcadoEnviadoEn: f.marcado_enviado_en, por: f.por,
});
