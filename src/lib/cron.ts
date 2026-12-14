import "server-only";
import { NextResponse } from "next/server";
import { generarCargos, actualizarVencidos, type ResultadoGeneracion } from "@/lib/cargos";
import { hoyMx, mesDeParametro, primerDiaMes } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/admin";

/** Cliente con service role, o la respuesta 503 si no está configurada. */
export function clienteCron() {
  try { return { admin: createAdminClient() }; }
  catch { return { error: NextResponse.json({ ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY: los crons no pueden operar" }, { status: 503 }) }; }
}

/** Periodo pedido por `?periodo=YYYY-MM` (no futuro) o null si no se pidió; "invalido" si viene mal. */
export function periodoDeConsulta(req: Request): string | null | "invalido" {
  const p = new URL(req.url).searchParams.get("periodo");
  if (p === null) return null;
  const mes = mesDeParametro(p);
  return mes && mes <= primerDiaMes(hoyMx()) ? mes : "invalido";
}

export const respuestaPeriodoInvalido = () => NextResponse.json({ ok: false, error: "periodo inválido: usa YYYY-MM y no uno futuro" }, { status: 400 });

export type ResumenDiario = {
  ok: boolean; fecha: string;
  generacion: (ResultadoGeneracion & { motivo: "dia-1" | "mes-sin-cargos" | "solicitado" }) | null;
  vencidos: { ok: true; actualizados: number } | { ok: false; error: string };
};

/**
 * Tarea diaria. Corre todos los días (Railway Cron):
 *  1) Genera los cargos del mes el día 1 — y, por si ese día el cron no corrió, cualquier otro día en que el mes siga sin cargos.
 *  2) Marca como vencidos los cargos no pagados que ya pasaron su día de pago + días de gracia.
 */
export async function ejecutarDiario(admin: ReturnType<typeof createAdminClient>, periodoPedido: string | null): Promise<ResumenDiario> {
  const hoy = hoyMx();
  const mes = primerDiaMes(hoy);
  let objetivo: { periodo: string; motivo: "dia-1" | "mes-sin-cargos" | "solicitado" } | null = null;

  if (periodoPedido) objetivo = { periodo: periodoPedido, motivo: "solicitado" };
  else if (hoy === mes) objetivo = { periodo: mes, motivo: "dia-1" };
  else {
    const { count } = await admin.from("cargos").select("id", { count: "exact", head: true }).eq("periodo", mes);
    if (count === 0) objetivo = { periodo: mes, motivo: "mes-sin-cargos" };
  }

  const generacion = objetivo ? { ...(await generarCargos(admin, objetivo.periodo, "cron-diario")), motivo: objetivo.motivo } : null;
  const vencidos = await actualizarVencidos(admin);
  const resumen: ResumenDiario = { ok: (generacion?.ok ?? true) && vencidos.ok, fecha: hoy, generacion, vencidos };
  console.log(JSON.stringify({ evento: "cron-diario", ...resumen }));
  return resumen;
}
