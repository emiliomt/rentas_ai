import type { ZodError } from "zod";

export type EstadoForm = {
  ok?: boolean;
  mensaje?: string;
  errores?: Record<string, string>;
  valores?: Record<string, string>;
  /** Solo para acciones que muestran un secreto una vez (contraseña temporal). */
  secreto?: string;
};

/** FormData → objeto plano (ignora archivos). Si hay claves repetidas, gana la última. */
export function planoDeForm(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) out[k] = v;
  return out;
}

export function estadoDesdeZod(error: ZodError, fd: FormData): EstadoForm {
  const errores: Record<string, string> = {};
  for (const issue of error.issues) {
    const campo = String(issue.path[0] ?? "_");
    errores[campo] ??= issue.message;
  }
  return { ok: false, mensaje: "Revisa los campos marcados.", errores, valores: planoDeForm(fd) };
}

type ErrorDb = { code?: string; message?: string };

/**
 * ¿El error significa que a la base le falta una migración (tabla, vista, columna o función inexistente)?
 * PGRST204/205/202 = PostgREST no encuentra la columna/relación/función; 42703/42P01/42883 = errores de Postgres equivalentes.
 */
export const esErrorDeEsquema = (error: ErrorDb): boolean =>
  ["PGRST200", "PGRST202", "PGRST204", "PGRST205", "42703", "42P01", "42883"].includes(error.code ?? "");

export const MENSAJE_ESQUEMA =
  "A la base de datos le falta aplicar una migración reciente. Revisa /api/health y el README («Actualizar la base de datos»).";

const UNICOS: Record<string, string> = {
  unidades_propiedad_id_identificador_key: "Ya existe una unidad con ese identificador en esa propiedad.",
  contratos_unidad_activo_uniq: "Esa unidad ya tiene un contrato activo. Termínalo o cancélalo primero.",
  profiles_propietario_uniq: "Ese propietario ya tiene acceso al portal.",
};

/** Traduce errores de Postgres/PostgREST a mensajes para el operador. */
export function mensajeDeDb(error: ErrorDb, contexto: "guardar" | "eliminar"): string {
  const msg = error.message ?? "";
  if (esErrorDeEsquema(error)) {
    console.error("[db] esquema desactualizado:", error.code, msg);
    return MENSAJE_ESQUEMA;
  }
  // Errores que lanzan nuestras funciones de Postgres (errcode P0001): están redactados para la persona operadora.
  if (error.code === "P0001") return msg;
  if (error.code === "23505") {
    const restriccion = Object.keys(UNICOS).find((k) => msg.includes(k));
    return restriccion ? (UNICOS[restriccion] as string) : "Ya existe un registro con esos datos.";
  }
  if (error.code === "23503") {
    return contexto === "eliminar"
      ? "No se puede eliminar: tiene registros relacionados (por ejemplo unidades, contratos o pagos)."
      : "Una de las opciones seleccionadas ya no existe. Recarga la página.";
  }
  if (error.code === "23514") {
    // Mensajes de nuestros triggers (liquidación congelada, pago que excede el saldo): en español y sin datos internos.
    if (/liquidaci[oó]n|excede el saldo|referencia de la transferencia|monto transferido|referencia es demasiado larga/i.test(msg)) return msg;
    return "Algún dato no cumple las reglas del sistema. Revisa los campos.";
  }
  if (error.code === "42501") {
    console.error("[db] 42501", msg); // motivo real (p. ej. «permission denied for function …») para los Deploy Logs; al usuario no se le muestra
    return "No tienes permiso para esta operación.";
  }
  console.error("[db]", error.code, msg);
  return "Ocurrió un error inesperado. Intenta de nuevo.";
}

export const estadoDb = (error: ErrorDb, fd: FormData, contexto: "guardar" | "eliminar" = "guardar"): EstadoForm => ({
  ok: false,
  mensaje: mensajeDeDb(error, contexto),
  valores: planoDeForm(fd),
});

/** Fila de la base → valores de formulario (null → "", boolean → "on"/""). */
export function valoresDeFila(fila: Record<string, unknown>, claves: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of claves) {
    const v = fila[k];
    out[k] = v == null ? "" : typeof v === "boolean" ? (v ? "on" : "") : String(v);
  }
  return out;
}
