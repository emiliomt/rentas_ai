import "server-only";
import { DryRunMessagingProvider } from "./dry-run";
import type { MessagingProvider } from "./proveedor";
import { WhatsAppCloudProvider } from "./whatsapp-cloud";

/** Proveedor activo según MESSAGING_PROVIDER (por defecto «dry-run»). Otro valor = error claro, no un silencio. */
export function obtenerProveedorMensajeria(env: Record<string, string | undefined> = process.env): MessagingProvider {
  const nombre = (env.MESSAGING_PROVIDER ?? "dry-run").trim().toLowerCase();
  if (nombre === "dry-run") return new DryRunMessagingProvider();
  if (nombre === "whatsapp_cloud") return new WhatsAppCloudProvider();
  throw new Error(`MESSAGING_PROVIDER «${nombre}» no existe: usa «dry-run» o «whatsapp_cloud».`);
}
