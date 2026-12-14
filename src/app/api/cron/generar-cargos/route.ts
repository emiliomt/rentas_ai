import { NextResponse } from "next/server";
import { generarCargos } from "@/lib/cargos";
import { clienteCron, periodoDeConsulta, respuestaPeriodoInvalido } from "@/lib/cron";
import { verificarCron } from "@/lib/cron-auth";
import { hoyMx, primerDiaMes } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/cron/generar-cargos[?periodo=YYYY-MM]  → solo genera cargos (por defecto, los del mes actual). Idempotente. */
export async function POST(req: Request) {
  const rechazo = verificarCron(req);
  if (rechazo) return rechazo;
  const pedido = periodoDeConsulta(req);
  if (pedido === "invalido") return respuestaPeriodoInvalido();
  const c = clienteCron();
  if ("error" in c) return c.error;
  const r = await generarCargos(c.admin, pedido ?? primerDiaMes(hoyMx()), "cron-generar-cargos");
  console.log(JSON.stringify({ evento: "cron-generar-cargos", ...r }));
  return NextResponse.json(r, { status: r.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
}
