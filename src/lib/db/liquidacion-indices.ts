// Sin importaciones: lo usa también el script de migración (Node, sin alias @/).
export const INDICES_LIQUIDACION = [
  { coleccion: "gastos", llave: { propietarioId: 1, fecha: 1 }, opciones: { name: "gastos_alcance_idx" } },
  { coleccion: "gastos", llave: { liquidacionId: 1 }, opciones: { name: "gastos_liquidacion_idx" } },
  { coleccion: "gastos", llave: { aprobacion: 1 }, opciones: { partialFilterExpression: { aprobacion: "pendiente_aprobacion_propietario" }, name: "gastos_aprobacion_idx" } },
  { coleccion: "aprobaciones", llave: { tokenHash: 1 }, opciones: { unique: true, name: "aprobaciones_token_uniq" } },
  { coleccion: "aprobaciones", llave: { gastoId: 1 }, opciones: { name: "aprobaciones_gasto_idx" } },
  { coleccion: "liquidaciones", llave: { propietarioId: 1, periodo: 1 }, opciones: { unique: true, name: "liquidaciones_propietario_periodo_uniq" } },
] as const;
