import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { MockPaymentProvider } from "./mock";
import type { Movimiento, PaymentProvider } from "./proveedor";

/** Proveedor activo según PAYMENT_PROVIDER (por defecto «mock»). Otro valor = error claro, no un silencio. */
export function obtenerProveedorPagos(): PaymentProvider {
  const nombre = (process.env.PAYMENT_PROVIDER ?? "mock").trim().toLowerCase();
  if (nombre !== "mock") throw new Error(`PAYMENT_PROVIDER «${nombre}» no está implementado: solo existe «mock». Escribe una implementación de PaymentProvider.`);
  return new MockPaymentProvider({
    secreto: process.env.PAYMENT_WEBHOOK_SECRET,
    buscarEvento: async (referencia): Promise<Movimiento | null> => {
      const { data } = await createAdminClient().from("eventos_pago").select("referencia, clabe, monto, resultado, created_at").eq("referencia", referencia).maybeSingle();
      return data ? { referencia: data.referencia, clabe: data.clabe, monto: Number(data.monto), resultado: data.resultado as Record<string, unknown> | null, recibidoEn: data.created_at } : null;
    },
  });
}
