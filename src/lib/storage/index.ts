import "server-only";
import { almacenMemoria } from "./memoria";
import { almacenR2, configR2DeEntorno } from "./r2";
import type { Almacen } from "./tipos";

/** R2 si hay credenciales; si no, memoria (dry-run). Nada del flujo actual usa esto todavía (sigue Supabase Storage). */
export function obtenerAlmacen(): Almacen {
  const cfg = configR2DeEntorno();
  return cfg ? almacenR2(cfg) : almacenMemoria();
}
