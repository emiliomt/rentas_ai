import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerProveedorPagos } from "@/services/pagos";
import { procesarEventoPago } from "@/services/pagos/procesar";
import { ErrorWebhook } from "@/services/pagos/proveedor";

export const dynamic = "force-dynamic";
const MAX_CUERPO = 32 * 1024;

/**
 * Webhook de depósitos. El proveedor llama aquí; la firma se verifica en la implementación de PaymentProvider.
 * La conciliación (por CLABE, parcial, sin match, excedente) la hace Postgres: receive_payment_webhook().
 * Responde 200 también cuando el depósito queda «sin match» (ya está registrado como pendiente; reintentarlo no sirve).
 */
export async function POST(req: Request) {
  try {
    const cuerpo = await req.text();
    if (cuerpo.length > MAX_CUERPO) return NextResponse.json({ ok: false, error: "Cuerpo demasiado grande" }, { status: 413 });
    const evento = await obtenerProveedorPagos().recibirWebhook(req.headers, cuerpo);
    const r = await procesarEventoPago(createAdminClient(), evento, "webhook");
    if (!r.ok) {
      console.error("[webhook pagos]", r.error.code, r.error.message);
      return NextResponse.json({ ok: false, error: r.error.code === "P0001" ? r.error.message : "No se pudo procesar el pago" }, { status: r.error.code === "P0001" ? 422 : 500 });
    }
    return NextResponse.json({ ok: true, ...r.resultado });
  } catch (e) {
    if (e instanceof ErrorWebhook) return NextResponse.json({ ok: false, error: e.message }, { status: e.estado });
    console.error("[webhook pagos]", e);
    return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
  }
}
