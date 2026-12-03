const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111";
const S = process.argv[2];
const log = (...a) => console.log(...a);
let fails = 0;
const vis = async (loc) => { try { await loc.waitFor({ state: "visible", timeout: 5000 }); return true; } catch { return false; } };
const check = (name, ok, extra = "") => { log(ok ? "✔" : "✘", name, extra); if (!ok) fails++; };

async function login(page, email, pass, next) {
  await page.goto(B + "/login" + (next ? "?next=" + encodeURIComponent(next) : ""));
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error"), { timeout: 15000 }), page.click('button[type=submit]')]);
}

const M = "http://127.0.0.1:54321";
const MARIA = "a1000000-0000-4000-8000-0000000000a1"; // propietario_id del perfil de María en el mock
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);

(async () => {
  // datos de María (el mock emula RLS: sin datos suyos no habría nada que listar)
  await post("propietarios", { id: MARIA, nombre: "María Garza", email: "maria.garza@demo.anzu.test", comision_pct: 5 });
  const col = await post("propiedades", { nombre: "[FICTICIO] Colotlán", direccion: "x", ciudad: "Colotlán", propietario_id: MARIA });
  await post("unidades", { propiedad_id: col.id, identificador: "Casa 1", estado: "rentada" });
  await post("unidades", { propiedad_id: col.id, identificador: "Casa 3", estado: "vacia" });
  const browser = await chromium.launch();
  const phone = { ...devices["iPhone 13"] };

  // --- Admin (móvil)
  let ctx = await browser.newContext({ ...phone, locale: "es-MX", deviceScaleFactor: 2 });
  let page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  check("admin entra a /admin", new URL(page.url()).pathname === "/admin", page.url());
  check("admin ve su nombre", await page.getByText("Hola, Operador").isVisible());
  check("hay pestañas inferiores en móvil", await page.locator("nav[aria-label=Principal]").last().isVisible());
  await page.screenshot({ path: S + "/admin-movil.png" });
  await page.goto(B + "/portal"); check("admin en /portal → /admin", new URL(page.url()).pathname === "/admin");
  await page.goto(B + "/admin/liquidaciones"); check("Liquidaciones ya es una pantalla real", await vis(page.getByRole("heading", { name: "Liquidaciones" })));
  await page.goto(B + "/admin/inventada"); check("sección inexistente → 404", await page.getByText("Página no encontrada").isVisible());
  await page.goto(B + "/admin/mas"); check("página Más lista secciones", await vis(page.locator("main").getByText("Contratos")));
  await page.goto(B + "/login"); check("con sesión, /login → /admin", new URL(page.url()).pathname === "/admin");
  await page.goto(B + "/admin");
  await page.getByRole("button", { name: "Salir" }).click(); await page.waitForURL("**/login");
  await page.goto(B + "/admin"); check("tras salir, /admin → /login", new URL(page.url()).pathname === "/login");
  await ctx.close();

  // --- Propietario (móvil)
  ctx = await browser.newContext({ ...phone, locale: "es-MX", deviceScaleFactor: 2 });
  page = await ctx.newPage();
  await login(page, "maria.garza@demo.anzu.test", "demo-anzu-2026", "/admin/gastos"); // next ajeno al rol
  check("propietario con next=/admin → /portal", new URL(page.url()).pathname === "/portal", page.url());
  check("portal lista unidades (vía RLS)", await page.getByText("Casa 3").isVisible());
  await page.screenshot({ path: S + "/portal-movil.png" });
  for (const p of ["/admin", "/admin/liquidaciones"]) { await page.goto(B + p); check(`propietario ${p} → /portal`, new URL(page.url()).pathname === "/portal"); }
  await ctx.close();

  // --- Errores de login
  ctx = await browser.newContext({ ...phone, locale: "es-MX" }); page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "mala");
  check("credenciales malas → mensaje genérico", await vis(page.getByText("Correo o contraseña incorrectos.")));
  await login(page, "huerfano@demo.anzu.test", "demo-anzu-2026");
  check("usuario sin perfil → sin acceso", await vis(page.getByText("aún no tiene acceso")), page.url());
  await page.goto(B + "/admin"); check("sin perfil no entra a /admin", new URL(page.url()).pathname === "/login");
  await login(page, "permiso@demo.anzu.test", "demo-anzu-2026");
  check("error al LEER el perfil ≠ «sin perfil»: mensaje distinto", (await vis(page.getByText(/problema del sistema/))) && !(await page.getByText("aún no tiene acceso").count()));
  await ctx.close();

  // --- Escritorio
  ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" }); page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  check("escritorio: menú lateral visible", await page.getByRole("link", { name: "Liquidaciones" }).first().isVisible());
  await page.screenshot({ path: S + "/admin-escritorio.png" });
  await ctx.close();

  await browser.close();
  log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
