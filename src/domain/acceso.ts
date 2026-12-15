/** Reglas de acceso por ruta/rol. Lógica pura: la usan el middleware y las pruebas. */
export type Rol = "admin" | "propietario";

export const RUTA_INICIO: Record<Rol, string> = { admin: "/admin", propietario: "/portal" };

const PUBLICAS = ["/login", "/api/cron", "/api/health", "/api/webhooks", "/aprobar", "/api/estado-cuenta"]; // /aprobar/* y /api/estado-cuenta/* se abren con un enlace firmado (sin sesión); /api/cron/* con CRON_SECRET; /api/webhooks/* con firma del proveedor; /api/health no expone datos

const esRuta = (pathname: string, base: string) => pathname === base || pathname.startsWith(base + "/");

export function esRutaPublica(pathname: string): boolean {
  return PUBLICAS.some((p) => esRuta(pathname, p));
}

/** Acepta solo rutas internas que el rol puede abrir; evita open-redirect y rebotes entre áreas. */
export function rutaSegura(next: string | null | undefined, rol: Rol): string {
  const inicio = RUTA_INICIO[rol];
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return inicio;
  const path = next.split(/[?#]/)[0] ?? "";
  if (esRutaPublica(path)) return inicio;
  return esRuta(path, inicio) ? next : inicio;
}

/**
 * Devuelve a dónde redirigir, o null si la petición puede continuar.
 * - sin sesión: solo rutas públicas; el resto va a /login?next=…
 * - con sesión: /login y / llevan al inicio del rol; /admin es solo admin; /portal es solo propietario.
 */
export function decidirRedireccion(pathname: string, rol: Rol | null): string | null {
  if (!rol) {
    if (esRutaPublica(pathname)) return null;
    return pathname === "/" ? "/login" : `/login?next=${encodeURIComponent(pathname)}`;
  }
  const inicio = RUTA_INICIO[rol];
  if (pathname === "/" || pathname === "/login") return inicio;
  if (esRuta(pathname, "/admin") && rol !== "admin") return RUTA_INICIO.propietario;
  if (esRuta(pathname, "/portal") && rol !== "propietario") return RUTA_INICIO.admin;
  return null;
}
