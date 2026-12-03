#!/usr/bin/env node
// Llama a un cron de la app. Es lo que ejecuta Railway Cron (no necesita curl ni dependencias).
//
//   node scripts/cron-llamar.mjs [diario|generar-cargos|actualizar-vencidos] [YYYY-MM]
//
// Variables: APP_URL (URL pública de la app, con https://) y CRON_SECRET (la misma que tiene la app).
// Sale con código ≠ 0 si la llamada falla, para que Railway marque la ejecución como fallida.
const TAREAS = new Set(["diario", "generar-cargos", "actualizar-vencidos"]);
const [tarea = "diario", periodo] = process.argv.slice(2);

const fallar = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };
if (!TAREAS.has(tarea)) fallar(`Tarea desconocida «${tarea}». Usa: ${[...TAREAS].join(", ")}`);

const base = process.env.APP_URL?.trim().replace(/\/+$/, "");
const secreto = process.env.CRON_SECRET?.trim();
if (!base || !/^https?:\/\//.test(base)) fallar("Falta APP_URL (URL pública de la app, con https://).");
if (!secreto) fallar("Falta CRON_SECRET.");
if (periodo !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) fallar("El periodo debe ser YYYY-MM.");

const url = `${base}/api/cron/${tarea}${periodo ? `?periodo=${periodo}` : ""}`;
try {
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${secreto}` }, signal: AbortSignal.timeout(60_000) });
  const cuerpo = await r.text();
  console.log(`${r.ok ? "✔" : "✘"} ${tarea} → HTTP ${r.status}\n${cuerpo}`);
  process.exit(r.ok ? 0 : 1);
} catch (e) {
  fallar(`No se pudo llamar a ${base}: ${e instanceof Error ? e.message : e}`);
}
