import { NextResponse } from "next/server";
import { clienteCron, ejecutarDiario, periodoDeConsulta, respuestaPeriodoInvalido } from "@/lib/cron";
import { verificarCron } from "@/lib/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/cron/diario  (Authorization: Bearer $CRON_SECRET). `?periodo=YYYY-MM` fuerza la generación de ese mes. */
export async function POST(req: Request) {
  const rechazo = verificarCron(req);
  if (rechazo) return rechazo;
  const periodo = periodoDeConsulta(req);
  if (periodo === "invalido") return respuestaPeriodoInvalido();
  const c = clienteCron();
  if ("error" in c) return c.error;
  const resumen = await ejecutarDiario(c.admin, periodo);
  return NextResponse.json(resumen, { status: resumen.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
}
