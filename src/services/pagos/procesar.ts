import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventoPago } from "./proveedor";

export type ResultadoConciliacion = {
  resultado: "conciliado" | "parcial" | "excedente" | "sin_match";
  duplicado?: boolean;
  aplicado?: number;
  excedente?: number;
  pagos?: string[];
  pendiente_id?: string | null;
};

/** La conciliación vive en Postgres (receive_payment_webhook): aquí solo se llama. Mismo camino para el webhook, el simulador y n8n. */
export async function procesarEventoPago(supabase: SupabaseClient, e: EventoPago, etiqueta = "webhook") {
  const { data, error } = await supabase.rpc("receive_payment_webhook", {
    p_clabe: e.clabe, p_monto: e.monto, p_referencia: e.referencia, p_metodo: e.metodo, p_fecha: e.fecha ?? null, p_payload: e.crudo, p_actor_id: etiqueta,
  });
  if (error) return { ok: false as const, error };
  return { ok: true as const, resultado: data as ResultadoConciliacion };
}

/** Pide una CLABE al proveedor y la registra con assign_clabe(). Reintenta si la base dice que ya está en uso. */
export async function asegurarClabe(
  supabase: SupabaseClient,
  proveedor: { asignarClabe(c: { id: string }): Promise<{ clabe: string; proveedor: string }> },
  contratoId: string,
): Promise<{ ok: true; clabe: string } | { ok: false; mensaje: string }> {
  const { data: actual } = await supabase.from("contratos").select("clabe_referencia").eq("id", contratoId).maybeSingle();
  if (actual?.clabe_referencia) return { ok: true, clabe: actual.clabe_referencia };
  for (let intento = 0; intento < 3; intento++) {
    const { clabe, proveedor: nombre } = await proveedor.asignarClabe({ id: intento === 0 ? contratoId : `${contratoId}#${intento}` });
    const { error } = await supabase.rpc("assign_clabe", { p_contrato_id: contratoId, p_clabe: clabe, p_proveedor: nombre });
    if (!error) return { ok: true, clabe };
    if (!/otro contrato/.test(error.message)) return { ok: false, mensaje: error.code === "P0001" ? error.message : "No se pudo asignar la CLABE." };
  }
  return { ok: false, mensaje: "No se pudo asignar una CLABE única. Intenta de nuevo." };
}
