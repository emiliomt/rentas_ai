import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { detectarTipo, nombreSeguro, LIMITE_BYTES, MIME, type TipoArchivo } from "@/lib/archivos-puro";

export type ResultadoSubida = { ok: true; path: string } | { ok: false; mensaje: string };

/** File del formulario, o null si el input vino vacío. */
export function archivoDeForm(fd: FormData, nombre: string): File | null {
  const f = fd.get(nombre);
  return f instanceof File && f.size > 0 ? f : null;
}

/** Todos los archivos no vacíos de un input `multiple`. */
export function archivosDeForm(fd: FormData, nombre: string): File[] {
  return fd.getAll(nombre).filter((f): f is File => f instanceof File && f.size > 0);
}

/**
 * Valida (tamaño + firma real del archivo, no solo la extensión) y sube a un bucket privado.
 * Ruta: {carpeta}/{uuid}-{nombre-seguro}.{ext}; la carpeta decide quién puede leerlo (ver migración 3).
 */
export async function subirArchivo(
  supabase: SupabaseClient, bucket: string, carpeta: string, archivo: File, permitidos: TipoArchivo[],
): Promise<ResultadoSubida> {
  if (archivo.size > LIMITE_BYTES) return { ok: false, mensaje: "El archivo pesa más de 10 MB." };
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const tipo = detectarTipo(bytes);
  if (!tipo || !permitidos.includes(tipo)) {
    return { ok: false, mensaje: `Tipo de archivo no permitido. Usa: ${permitidos.map((t) => t.toUpperCase()).join(", ")}.` };
  }
  const path = `${carpeta}/${crypto.randomUUID()}-${nombreSeguro(archivo.name)}.${tipo === "jpeg" ? "jpg" : tipo}`;
  const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: MIME[tipo], upsert: false });
  if (error) {
    console.error("[storage]", error.message);
    return { ok: false, mensaje: "No se pudo subir el archivo. Intenta de nuevo." };
  }
  return { ok: true, path };
}

/** Borrado de mejor esfuerzo: un huérfano en Storage es preferible a bloquear la operación. */
export async function borrarArchivo(supabase: SupabaseClient, bucket: string, path: string | null | undefined) {
  if (!path) return;
  const { error } = await supabase.storage.from(bucket).remove([path]);
  if (error) console.error("[storage] no se pudo borrar", bucket, path, error.message);
}

export async function urlFirmada(supabase: SupabaseClient, bucket: string, path: string | null | undefined, segundos = 300) {
  if (!path) return null;
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, segundos);
  return data?.signedUrl ?? null;
}
