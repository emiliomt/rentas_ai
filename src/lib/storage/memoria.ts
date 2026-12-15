import { acotarSegundos, claveValida, type Almacen } from "./tipos";

/** Almacén en memoria: pruebas y dry-run sin credenciales de R2. */
export function almacenMemoria(): Almacen & { objetos: Map<string, { bytes: Uint8Array; contentType: string }> } {
  const objetos = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const exigir = (k: string) => { if (!claveValida(k)) throw new Error("Clave de archivo inválida."); };
  return {
    objetos,
    async subir(k, bytes, contentType) { exigir(k); objetos.set(k, { bytes, contentType }); },
    async borrar(k) { exigir(k); objetos.delete(k); },
    async urlFirmada(k, s) { exigir(k); return `memoria://${k}?expira=${acotarSegundos(s)}`; },
  };
}
