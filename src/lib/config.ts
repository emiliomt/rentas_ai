/**
 * Verificación de la configuración de despliegue. Segura para Edge/middleware (sin imports de Node) y sin revelar valores.
 * Un despliegue sin variables compila bien pero falla en cada petición; esto convierte ese 500 opaco en un diagnóstico claro.
 */
export type EstadoConfig = {
  /** Lo mínimo para que la app funcione. */
  ok: boolean;
  /** Variables obligatorias ausentes. */
  faltantes: string[];
  /** Variables presentes pero con formato inválido. */
  invalidas: string[];
  /** Opcionales hoy, necesarias para ciertas funciones (crear accesos, crons). */
  advertencias: string[];
};

const urlHttp = (v: string | undefined) => {
  try { const u = new URL(v ?? ""); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
};

export function estadoConfig(env: Record<string, string | undefined> = process.env): EstadoConfig {
  const faltantes: string[] = [];
  const invalidas: string[] = [];
  const advertencias: string[] = [];

  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!url) faltantes.push("NEXT_PUBLIC_SUPABASE_URL");
  else if (!urlHttp(url)) invalidas.push("NEXT_PUBLIC_SUPABASE_URL (debe empezar con https://)");

  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) faltantes.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) advertencias.push("SUPABASE_SERVICE_ROLE_KEY (sin ella no se pueden crear accesos de propietarios ni correr los crons)");
  const cron = env.CRON_SECRET?.trim();
  if (!cron) advertencias.push("CRON_SECRET (necesaria para los crons)");
  else if (cron.length < 16) invalidas.push("CRON_SECRET (mínimo 16 caracteres)");
  const hook = env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (!hook) advertencias.push("PAYMENT_WEBHOOK_SECRET (necesaria para recibir depósitos en /api/webhooks/pagos; sin ella el webhook está deshabilitado)");
  else if (hook.length < 16) advertencias.push("PAYMENT_WEBHOOK_SECRET (mínimo 16 caracteres; el webhook de pagos queda deshabilitado)");
  const enlaces = env.LINK_SIGNING_SECRET?.trim();
  if (!enlaces) advertencias.push("LINK_SIGNING_SECRET (necesaria para el enlace firmado al estado de cuenta en el mensaje de depósito; sin ella no se genera)");
  else if (enlaces.length < 16) advertencias.push("LINK_SIGNING_SECRET (mínimo 16 caracteres; el enlace firmado queda deshabilitado)");

  return { ok: faltantes.length === 0 && !invalidas.some((i) => i.startsWith("NEXT_PUBLIC_")), faltantes, invalidas, advertencias };
}

/**
 * Cabeceras para llamar a la API de Supabase con una llave a mano (fetch). Las llaves nuevas
 * (`sb_publishable_…` / `sb_secret_…`) NO son JWT: van solo en `apikey`; mandarlas también como
 * `Authorization: Bearer` las rechaza el gateway. Las llaves clásicas (JWT `eyJ…`) admiten ambas.
 */
export function cabecerasApi(llave: string): Record<string, string> {
  return llave.startsWith("eyJ") ? { apikey: llave, authorization: `Bearer ${llave}` } : { apikey: llave };
}

let avisado = false;
/** Deja el motivo en los logs de Railway (una vez por instancia). */
export function registrarConfigRota(c: EstadoConfig) {
  if (avisado) return;
  avisado = true;
  console.error(
    `[config] La app no puede arrancar: ${[...c.faltantes.map((f) => `falta ${f}`), ...c.invalidas.map((i) => `inválida ${i}`)].join("; ")}. ` +
      "Defínelas en Railway → Variables y vuelve a desplegar. Diagnóstico: /api/health",
  );
}

/** Página mínima de configuración (sin dependencias de React ni de Supabase). */
export function paginaConfigRota(c: EstadoConfig): string {
  const li = (t: string) => `<li><code>${t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!)}</code></li>`;
  return `<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Falta configurar · Anzu Rentas</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#1c1917}h1{color:#195640;font-size:1.4rem}code{background:#f5f5f4;padding:.1rem .35rem;border-radius:.25rem}</style></head>
<body><h1>Falta configurar la aplicación</h1>
<p>El servidor está en marcha, pero no puede conectarse a Supabase porque la configuración está incompleta:</p>
<ul>${[...c.faltantes.map((f) => li(`falta ${f}`)), ...c.invalidas.map((i) => li(`inválida ${i}`))].join("")}</ul>
<p>Defínelas en Railway (<strong>Variables</strong>) y vuelve a desplegar. Puedes revisar el estado en <code>/api/health</code>.</p></body></html>`;
}
