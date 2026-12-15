import "server-only";
import { headers } from "next/headers";

/** Origen público de la app (https://dominio) a partir de la petición actual; sirve para armar enlaces absolutos. */
export async function origenPublico(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
