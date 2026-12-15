/** Almacenamiento privado de documentos. Implementaciones: R2 (S3 compatible), memoria (pruebas / dry-run). */
export interface Almacen {
  subir(clave: string, bytes: Uint8Array, contentType: string): Promise<void>;
  borrar(clave: string): Promise<void>;
  /** URL temporal de lectura (nunca pública). */
  urlFirmada(clave: string, segundos?: number): Promise<string>;
}

export const SEGUNDOS_MAX_URL = 900;
/** Acota la vida de las URLs: por defecto 5 min, máximo 15. */
export const acotarSegundos = (s = 300): number => Math.min(Math.max(Math.trunc(s) || 300, 1), SEGUNDOS_MAX_URL);

/** Una clave de objeto no puede escapar de su carpeta ni ser absoluta. */
export function claveValida(clave: string): boolean {
  return clave.length > 0 && clave.length <= 512 && !clave.startsWith("/") && !clave.split("/").some((p) => p === ".." || p === "." || p === "") && !clave.includes("\\");
}
