import { NextResponse } from "next/server";
import { cabecerasApi, estadoConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

/** Un objeto por migración reciente: si falta, la base está desactualizada. Se consulta con limit=0 (sin leer datos). */
const CENTINELAS = [
  { migracion: "20260101000006_liquidaciones", ruta: "v_pagos_liquidables?select=pago_id&limit=0" },
  { migracion: "20260101000009_datos_pago", ruta: "configuracion?select=datos_pago&limit=0" },
  { migracion: "20260101000012_campos_inquilino_y_cargo", ruta: "cargos?select=recordatorios_enviados&limit=0" },
  { migracion: "20260101000014_rieles_de_cobro", ruta: "contratos?select=clabe_referencia&limit=0" },
  { migracion: "20260101000015_liquidacion_y_aprobaciones", ruta: "configuracion?select=umbral_aprobacion_gasto&limit=0" },
  { migracion: "20260101000017_colocacion_de_inquilinos", ruta: "configuracion?select=colocacion_ingreso_multiplo&limit=0" },
];

/**
 * Diagnóstico de despliegue (público, sin sesión). Solo devuelve booleanos: nunca valores de variables.
 * Úsalo como Healthcheck Path en Railway y para entender por qué «abre con error».
 *   200 → configuración completa, Supabase responde y el esquema está migrado
 *   503 → algo falta (ver `problemas`)
 */
export async function GET() {
  const cfg = estadoConfig();
  const problemas: string[] = [];
  const respuesta = { configuracion: cfg.ok, supabase: null as null | boolean, esquema: null as null | boolean, administradores: null as null | boolean, problemas, advertencias: cfg.advertencias };

  if (!cfg.ok) {
    problemas.push(...cfg.faltantes.map((f) => `Falta ${f}`), ...cfg.invalidas.map((i) => `Inválida ${i}`));
    return NextResponse.json({ ok: false, ...respuesta }, { status: 503, headers: { "cache-control": "no-store" } });
  }

  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "");
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  try {
    const r = await fetch(`${base}/auth/v1/health`, { headers: cabecerasApi(anon), signal: AbortSignal.timeout(5000), cache: "no-store" });
    respuesta.supabase = r.ok;
    if (!r.ok) problemas.push(`Supabase respondió ${r.status}: revisa que la URL y la anon key sean del mismo proyecto`);
  } catch {
    respuesta.supabase = false;
    problemas.push("No se pudo conectar a Supabase: revisa NEXT_PUBLIC_SUPABASE_URL");
  }

  // ¿Se aplicaron las migraciones? Solo se puede verificar con la service role.
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (respuesta.supabase && service) {
    try {
      const r = await fetch(`${base}/rest/v1/configuracion?select=id&limit=1`, {
        headers: cabecerasApi(service), signal: AbortSignal.timeout(5000), cache: "no-store",
      });
      respuesta.esquema = r.ok;
      if (!r.ok) problemas.push(r.status === 404 ? "Las migraciones no están aplicadas en Supabase (falta la tabla configuracion): ejecuta `supabase db push`" : `La service role no pudo leer el esquema (${r.status})`);
    } catch { respuesta.esquema = false; problemas.push("No se pudo verificar el esquema de la base de datos"); }
  }

  // ¿Están aplicadas las migraciones recientes?
  if (respuesta.esquema && service) {
    for (const c of CENTINELAS) {
      try {
        const r = await fetch(`${base}/rest/v1/${c.ruta}`, { headers: cabecerasApi(service), signal: AbortSignal.timeout(5000), cache: "no-store" });
        if (!r.ok) {
          respuesta.esquema = false;
          problemas.push(`Falta aplicar la migración ${c.migracion} (README: «Actualizar la base de datos»)`);
        }
      } catch { /* sin dato */ }
    }
  }

  // ¿Existe al menos un administrador? Sin él nadie puede entrar (el seed no corre en producción).
  if (respuesta.esquema && service) {
    try {
      const r = await fetch(`${base}/rest/v1/profiles?select=id&rol=eq.admin&limit=1`, { headers: cabecerasApi(service), signal: AbortSignal.timeout(5000), cache: "no-store" });
      const filas = r.ok ? ((await r.json()) as unknown[]) : null;
      respuesta.administradores = filas ? filas.length > 0 : null;
      if (filas && filas.length === 0) problemas.push("No existe ningún administrador: crea tu fila en la tabla profiles (README, paso 3 de «Deploy en Railway»)");
    } catch { /* sin dato */ }
  }

  const ok = problemas.length === 0;
  return NextResponse.json({ ok, ...respuesta }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
