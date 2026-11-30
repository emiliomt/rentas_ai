/** Parte pura (sin Supabase) de la subida de archivos: se prueba con vitest. */
export const LIMITE_BYTES = 10 * 1024 * 1024;

export type TipoArchivo = "pdf" | "jpeg" | "png" | "webp" | "heic";

export const MIME: Record<TipoArchivo, string> = {
  pdf: "application/pdf", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic",
};

const ascii = (b: Uint8Array, desde: number, largo: number) => String.fromCharCode(...b.slice(desde, desde + largo));

/** Detecta el tipo por los primeros bytes; ignora el nombre y el Content-Type que mande el cliente. */
export function detectarTipo(b: Uint8Array): TipoArchivo | null {
  if (b.length >= 5 && ascii(b, 0, 5) === "%PDF-") return "pdf";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp" && ["heic", "heix", "hevc", "heim", "mif1", "msf1"].includes(ascii(b, 8, 4))) return "heic";
  return null;
}

/** Nombre de archivo apto para una ruta de Storage (sin acentos, sin extensión, ≤ 60 caracteres). */
export function nombreSeguro(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? "";   // descarta directorios (../, C:\…)
  const sinExt = base.replace(/\.[^.]*$/, "");
  const limpio = sinExt
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return limpio || "archivo";
}
