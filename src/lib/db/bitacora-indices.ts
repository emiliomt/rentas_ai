// Sin importaciones: lo usa también el script de migración (Node, sin alias @/).
export const INDICES_BITACORA = [
  { coleccion: "accionesLog", llave: { creadoEn: -1 }, opciones: { name: "log_creado_idx" } },
  { coleccion: "accionesLog", llave: { unidadId: 1, creadoEn: -1 }, opciones: { partialFilterExpression: { unidadId: { $type: "string" } }, name: "log_unidad_idx" } },
  { coleccion: "accionesLog", llave: { contratoId: 1, creadoEn: -1 }, opciones: { partialFilterExpression: { contratoId: { $type: "string" } }, name: "log_contrato_idx" } },
  { coleccion: "accionesLog", llave: { tipo: 1, creadoEn: -1 }, opciones: { name: "log_tipo_idx" } },
] as const;

/** Validador de esquema de la colección (se aplica al crearla). El `_id` y los campos de auditoría son obligatorios. */
export const VALIDADOR_BITACORA = {
  $jsonSchema: {
    bsonType: "object",
    required: ["_id", "tipo", "actorTipo", "actorId", "minutos", "payload", "creadoEn"],
    properties: {
      tipo: { bsonType: "string", minLength: 1, maxLength: 80 },
      actorTipo: { enum: ["usuario", "agente", "cron", "webhook"] },
      minutos: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 },
      payload: { bsonType: "object" },
      creadoEn: { bsonType: "string" },
    },
  },
} as const;

export const INDICES_RECORDATORIOS = [
  { coleccion: "recordatoriosLog", llave: { fecha: 1 }, opciones: { name: "recordatorios_fecha_idx" } },
  { coleccion: "recordatoriosLog", llave: { cargoId: 1 }, opciones: { name: "recordatorios_cargo_idx" } },
] as const;
