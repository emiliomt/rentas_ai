"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, planoDeForm, type EstadoForm } from "@/lib/crud";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { obtenerProveedorPagos } from "@/services/pagos";
import { normalizarEvento } from "@/services/pagos/mock";
import { procesarEventoPago } from "@/services/pagos/procesar";
import { ErrorWebhook } from "@/services/pagos/proveedor";

const CLABE_DESCONOCIDA = "999001000000000019";

const TEXTO: Record<string, string> = {
  conciliado: "Conciliado: el cargo quedó pagado.",
  parcial: "Pago parcial: se aplicó al cargo y queda saldo.",
  excedente: "Se aplicó lo que había de saldo; el excedente quedó como pendiente de conciliar.",
  sin_match: "Sin match: no hay contrato con esa CLABE; quedó como pendiente de conciliar.",
};

/** Simula el aviso del proveedor: pasa por la MISMA función de Postgres que el webhook real. Solo con el proveedor «mock». */
export async function simularDeposito(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (obtenerProveedorPagos().nombre !== "mock") return { ok: false, mensaje: "El simulador solo existe con el proveedor «mock»." };
  const v = planoDeForm(fd);
  const monto = Number((v.monto ?? "").replace(/[$,\s]/g, ""));
  const referencia = (v.referencia ?? "").trim() || `SIM-${Date.now()}`;
  const clabe = v.clabe === "desconocida" ? CLABE_DESCONOCIDA : (v.clabe ?? "");
  let evento;
  try {
    evento = normalizarEvento({ referencia, clabe, monto, metodo: v.metodo || "spei", ordenante: "Simulador", simulado: true });
  } catch (e) {
    if (e instanceof ErrorWebhook) return { ok: false, mensaje: e.message, valores: v };
    throw e;
  }
  const r = await procesarEventoPago(await createClient(), evento, "simulador");
  if (!r.ok) return estadoDb(r.error, fd);
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin/cobranza/pendientes");
  revalidatePath("/admin");
  const x = r.resultado;
  const base = x.duplicado ? "Esa referencia ya se había procesado (no se duplicó). " : "";
  return { ok: true, mensaje: `${base}${TEXTO[x.resultado] ?? x.resultado} Aplicado ${formatMXN(x.aplicado ?? 0)}${x.excedente ? `; pendiente ${formatMXN(x.excedente)}` : ""}.`, valores: { ...v, referencia: "" } };
}
