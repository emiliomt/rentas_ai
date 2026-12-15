import "server-only";
import { NextResponse } from "next/server";
import { generarCargos, actualizarVencidos, type ResultadoGeneracion } from "@/lib/cargos";
import { hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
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
  /** Borradores del mes anterior, solo el día de liquidación (configuracion.dia_liquidacion). */
  liquidaciones: ResumenLiquidaciones | null;
};

export type ResumenLiquidaciones = { ok: boolean; periodo: string; generadas: number; sinMovimientos: number; omitidas: number; fallidas: number };

/** Día de liquidación: deja listo el borrador del mes anterior de cada propietario (no paga nada ni envía mensajes). */
export async function generarLiquidacionesDelMes(admin: ReturnType<typeof createAdminClient>, hoy: string): Promise<ResumenLiquidaciones | null> {
  const { data: cfg } = await admin.from("configuracion").select("dia_liquidacion").eq("id", 1).maybeSingle();
  const dia = Number(cfg?.dia_liquidacion ?? 20);
  if (Number(hoy.slice(8, 10)) !== dia) return null;
  const periodo = sumarMeses(primerDiaMes(hoy), -1);
  const { data: propietarios, error } = await admin.from("propietarios").select("id").order("nombre");
  if (error) return { ok: false, periodo, generadas: 0, sinMovimientos: 0, omitidas: 0, fallidas: 1 };
  const r: ResumenLiquidaciones = { ok: true, periodo, generadas: 0, sinMovimientos: 0, omitidas: 0, fallidas: 0 };
  for (const p of propietarios ?? []) {
    const { error: e } = await admin.rpc("generate_settlement", { p_propietario_id: p.id, p_periodo: periodo, p_actor_id: "cron-liquidacion" });
    if (!e) r.generadas++;
    else if (e.code === "P0001" && e.message.includes("No hay movimientos")) r.sinMovimientos++;
    else if (e.code === "P0001") r.omitidas++;      // ya pagada o con un borrador anterior abierto: lo resuelve el administrador
    else { r.fallidas++; console.error("[cron] generate_settlement falló", e.code, e.message); }
  }
  r.ok = r.fallidas === 0;
  return r;
}

/**
 * Tarea diaria. Corre todos los días (Railway Cron):
 *  1) Genera los cargos del mes el día 1 — y, por si ese día el cron no corrió, cualquier otro día en que el mes siga sin cargos.
 *  2) Marca como vencidos los cargos no pagados que ya pasaron su día de pago + días de gracia.
 *  3) El día de liquidación (por defecto el 20) deja listos los borradores del mes anterior.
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
  const liquidaciones = await generarLiquidacionesDelMes(admin, hoy);
  const resumen: ResumenDiario = { ok: (generacion?.ok ?? true) && vencidos.ok && (liquidaciones?.ok ?? true), fecha: hoy, generacion, vencidos, liquidaciones };
  console.log(JSON.stringify({ evento: "cron-diario", ...resumen }));
  return resumen;
}
