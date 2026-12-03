// Base DESACTUALIZADA: al Supabase simulado le falta la migración 9 (configuracion.datos_pago).
// Arranca el mock con MOCK_SIN_MIGRACION_9=1 y la app con service role. Verifica que se explique QUÉ hacer.
const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };

(async () => {
  const h = await fetch(B + "/api/health").then(async (r) => ({ status: r.status, json: await r.json() }));
  ok("/api/health: 503 y nombra la migración que falta", h.status === 503 && h.json.esquema === false && h.json.problemas.some((p) => p.includes("20260101000009_datos_pago")), JSON.stringify(h.json));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" });
  const page = await ctx.newPage();
  await page.goto(B + "/login");
  await page.fill("input[name=email]", "admin@demo.anzu.test"); await page.fill("input[name=password]", "demo-anzu-2026");
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click("button[type=submit]")]);

  await page.goto(B + "/admin/configuracion");
  ok("configuración avisa de la migración faltante ANTES de que teclees nada", await vis(page.getByText(/falta aplicar una migración reciente/)));
  ok("y no muestra un formulario que no se podría guardar", (await page.locator("#campo-dias_gracia").count()) === 0);
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
