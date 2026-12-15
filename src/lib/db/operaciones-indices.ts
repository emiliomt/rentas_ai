// Sin importaciones: lo usa también el script de migración (Node, sin alias @/).

export const INDICES_INCIDENCIAS = [
  { coleccion: "incidencias", llave: { propietarioId: 1, estado: 1 }, opciones: { name: "incidencias_alcance_idx" } },
  { coleccion: "incidencias", llave: { unidadId: 1, estado: 1 }, opciones: { name: "incidencias_unidad_idx" } },
] as const;

export const INDICES_MENSAJES = [
  { coleccion: "mensajes", llave: { dedupeKey: 1 }, opciones: { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } }, name: "mensajes_dedupe_uniq" } },
  { coleccion: "mensajes", llave: { estado: 1, creadoEn: -1 }, opciones: { name: "mensajes_estado_idx" } },
  { coleccion: "mensajes", llave: { cargoId: 1 }, opciones: { name: "mensajes_cargo_idx" } },
] as const;

export const INDICES_COLOCACION = [
  { coleccion: "aplicantes", llave: { unidadId: 1, etapa: 1 }, opciones: { name: "aplicantes_unidad_idx" } },
  // Un solo aplicante a la vez puede estar «en contrato» por unidad.
  { coleccion: "aplicantes", llave: { unidadId: 1 }, opciones: { unique: true, partialFilterExpression: { etapa: "contrato" }, name: "aplicantes_unidad_contrato_uniq" } },
] as const;
