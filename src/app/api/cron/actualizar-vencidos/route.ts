import { NextResponse } from "next/server";
import { actualizarVencidos } from "@/lib/cargos";
import { clienteCron } from "@/lib/cron";
import { verificarCron } from "@/lib/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/cron/actualizar-vencidos → marca como vencidos los cargos que pasaron su día de pago + gracia. */
export async function POST(req: Request) {
  const rechazo = verificarCron(req);
  if (rechazo) return rechazo;
  const c = clienteCron();
  if ("error" in c) return c.error;
  const r = await actualizarVencidos(c.admin);
  console.log(JSON.stringify({ evento: "cron-actualizar-vencidos", ...r }));
  return NextResponse.json(r, { status: r.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
}
