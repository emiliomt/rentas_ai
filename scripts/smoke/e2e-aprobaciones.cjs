// Prueba de humo de la Fase 3 (aprobación de gastos por enlace de un solo uso, umbral configurable y enlaces públicos)
// contra el Supabase simulado. Las reglas de fondo (hash, expiración, permisos) las prueban las pruebas SQL.
const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const rpcDb = (fn, body) => fetch(`${M}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}

(async () => {
  const prop = await post("propietarios", { nombre: "Laura Aprueba", email: "laura@demo.anzu.test", comision_pct: 5 });
  const casa = await post("propiedades", { nombre: "Casa Roble", direccion: "Calle 2", ciudad: "Saltillo", propietario_id: prop.id });
  const u = await post("unidades", { propiedad_id: casa.id, identificador: "Casa R1", estado: "vacia" });
  const g1 = await rpcDb("register_expense", { p_unidad_id: u.id, p_concepto: "Cambio de boiler", p_categoria: "mantenimiento", p_monto: 5000, p_fecha: hoy, p_cobrar: true });
  const g2 = await rpcDb("register_expense", { p_unidad_id: u.id, p_concepto: "Foco", p_categoria: "mantenimiento", p_monto: 150, p_fecha: hoy, p_cobrar: true });
  let st = await estado();
  ok("gasto > umbral queda pendiente; uno chico no requiere aprobación",
    st.db.gastos.find((g) => g.id === g1).aprobacion === "pendiente_aprobacion_propietario" && st.db.gastos.find((g) => g.id === g2).aprobacion === "no_requerida");

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], locale: "es-MX" });
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- admin: lista, detalle y generación del enlace ----------
  await page.goto(B + "/admin/gastos");
  ok("lista: insignia «Pendiente de aprobación»", await vis(page.locator("li", { hasText: "Cambio de boiler" }).getByText("Pendiente de aprobación")));
  await page.goto(B + `/admin/gastos/${g1}`);
  ok("detalle: aviso de aprobación pendiente", await vis(page.getByText("Pendiente de aprobación del propietario")));
  await page.getByRole("button", { name: "Generar enlace de aprobación" }).click();
  await page.getByTestId("mensaje-aprobacion").waitFor();
  const msg = await page.getByTestId("mensaje-aprobacion").inputValue();
  const enlace = (/https?:\/\/\S+\/aprobar\/[0-9a-f]{64}/.exec(msg) || [])[0];
  ok("mensaje para copiar con enlace de 64 hex, a nombre del propietario", !!enlace && /Hola Laura,/.test(msg) && /\$5,000\.00/.test(msg), msg);
  st = await estado();
  ok("el token no se guarda en claro ni en la bitácora", !JSON.stringify(st.db.aprobaciones_gasto).includes(enlace.split("/").pop()) && !JSON.stringify(st.db.action_log).includes(enlace.split("/").pop()));
  ok("queda registrado el pedido de aprobación", st.db.action_log.some((a) => a.action_type === "expense_approval_requested"));

  // ---------- propietario: sin sesión, nueva pestaña ----------
  const pub = await (await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" })).newPage();
  const ruta = new URL(enlace).pathname;
  await pub.goto(B + ruta);
  ok("sin sesión: abre la pantalla de aprobación (no pide login)", new URL(pub.url()).pathname === ruta && (await vis(pub.getByTestId("gasto"))));
  ok("muestra concepto y monto", (await vis(pub.getByText("Cambio de boiler"))) && (await vis(pub.getByText("$5,000.00"))));
  st = await estado();
  ok("un GET no decide nada", st.db.gastos.find((g) => g.id === g1).aprobacion === "pendiente_aprobacion_propietario");
  await pub.reload();
  await pub.getByRole("button", { name: "Aprobar" }).click();
  ok("aprueba: mensaje de confirmación", await vis(pub.getByText("Gracias: aprobaste este gasto.")));
  st = await estado();
  const gg = st.db.gastos.find((g) => g.id === g1);
  ok("el gasto queda aprobado por el propietario", gg.aprobacion === "aprobado" && gg.aprobacion_por === `owner:${prop.id}`);
  const log = st.db.action_log.find((a) => a.action_type === "expense_approved");
  ok("la decisión queda en action_log (humano, propietario, approved_by)", log && log.actor_type === "human" && log.actor_id === `owner:${prop.id}` && log.approved_by === `owner:${prop.id}`);
  await pub.reload();
  ok("reabrir el enlace: ya usado, sin botones", (await vis(pub.getByText("Gracias: aprobaste este gasto."))) && (await pub.getByRole("button", { name: "Rechazar" }).count()) === 0);
  const rep = await fetch(`${M}/rest/v1/rpc/decide_expense_approval`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer svc", apikey: "svc" }, body: JSON.stringify({ p_token: enlace.split("/").pop(), p_decision: "rechazar" }) });
  ok("un segundo intento con el mismo token se rechaza", rep.status === 400, String(rep.status));
  await pub.goto(B + "/aprobar/" + "0".repeat(64));
  ok("token desconocido: «no es válido»", await vis(pub.getByText("Este enlace no es válido.")));
  await pub.goto(B + "/aprobar/basura");
  ok("token con formato inválido: «no es válido»", await vis(pub.getByText("Este enlace no es válido.")));

  // ---------- rechazo ----------
  const g3 = await rpcDb("register_expense", { p_unidad_id: u.id, p_concepto: "Pintura general", p_categoria: "mantenimiento", p_monto: 3200, p_fecha: hoy, p_cobrar: true });
  await page.goto(B + `/admin/gastos/${g3}`);
  await page.getByRole("button", { name: "Generar enlace de aprobación" }).click();
  await page.getByTestId("mensaje-aprobacion").waitFor();
  const e3 = (/https?:\/\/\S+\/aprobar\/[0-9a-f]{64}/.exec(await page.getByTestId("mensaje-aprobacion").inputValue()) || [])[0];
  await page.getByRole("button", { name: "Generar enlace de aprobación" }).click();
  await page.waitForTimeout(600);
  const e3b = (/https?:\/\/\S+\/aprobar\/[0-9a-f]{64}/.exec(await page.getByTestId("mensaje-aprobacion").inputValue()) || [])[0];
  ok("generar otro enlace reemplaza al anterior", e3 !== e3b);
  await pub.goto(e3);
  ok("el enlace reemplazado ya no sirve", await vis(pub.getByText(/ya no está vigente/)));
  await pub.goto(e3b);
  await pub.fill("input[name=nota]", "No autoricé esa obra");
  await pub.getByRole("button", { name: "Rechazar" }).click();
  ok("rechaza: aviso de que no se le cobrará", await vis(pub.getByText(/rechazaste este gasto y no se te cobrará/)));
  st = await estado();
  const r3 = st.db.gastos.find((g) => g.id === g3);
  ok("rechazado: no se cobra y guarda la nota", r3.aprobacion === "rechazado" && r3.cobrar_a_propietario === false && r3.aprobacion_nota === "No autoricé esa obra");
  ok("rechazo en action_log", st.db.action_log.some((a) => a.action_type === "expense_rejected" && a.actor_id === `owner:${prop.id}`));
  await page.goto(B + `/admin/gastos/${g3}`);
  ok("detalle del admin: rechazado con la nota", await vis(page.getByText(/Rechazado por el propietario: “No autoricé esa obra”/)));

  // ---------- liquidación: lo pendiente no se cobra ----------
  const g4 = await rpcDb("register_expense", { p_unidad_id: u.id, p_concepto: "Reja nueva", p_categoria: "mantenimiento", p_monto: 4100, p_fecha: hoy, p_cobrar: true });
  const gen = await rpcDb("generate_settlement", { p_propietario_id: prop.id, p_periodo: hoy.slice(0, 8) + "01" });
  ok("generate_settlement: solo cuenta lo aprobado / no requerido y avisa del pendiente",
    gen.gastos === 5150 && gen.gastos_pendientes === 1 && gen.gastos_pendientes_monto === 4100, JSON.stringify(gen));

  // ---------- umbral configurable ----------
  await page.goto(B + "/admin/configuracion");
  ok("configuración: umbral de aprobación y día de liquidación", (await vis(page.locator("#campo-umbral_aprobacion_gasto"))) && (await vis(page.locator("#campo-dia_liquidacion"))));
  await page.fill("#campo-umbral_aprobacion_gasto", "10000");
  await page.getByRole("button", { name: "Guardar" }).click();
  ok("configuración guardada", await vis(page.getByText(/Configuración guardada/)));
  const g5 = await rpcDb("register_expense", { p_unidad_id: u.id, p_concepto: "Pintura exterior", p_categoria: "mantenimiento", p_monto: 5000, p_fecha: hoy, p_cobrar: true });
  st = await estado();
  ok("con el umbral en 10,000, un gasto de 5,000 no requiere aprobación", st.db.gastos.find((g) => g.id === g5).aprobacion === "no_requerida");
  await page.goto(B + `/admin/gastos/${g4}`);
  await page.fill("#campo-monto", "12000"); await page.getByRole("button", { name: "Guardar" }).click();
  await page.waitForTimeout(800);
  st = await estado();
  ok("editar un gasto pendiente por encima del umbral lo mantiene pendiente", st.db.gastos.find((g) => g.id === g4).aprobacion === "pendiente_aprobacion_propietario");

  // ---------- rutas públicas ----------
  const r1 = await fetch(B + "/api/estado-cuenta/token-falso", { redirect: "manual" });
  ok("/api/estado-cuenta con token falso: 404 (no redirige a login)", r1.status === 404, String(r1.status));
  const r2 = await fetch(B + "/aprobar/" + "a".repeat(64), { redirect: "manual" });
  ok("/aprobar es pública (200)", r2.status === 200, String(r2.status));
  const r3b = await fetch(B + "/admin/gastos", { redirect: "manual" });
  ok("el resto sigue protegido", r3b.status >= 300 && r3b.status < 400, String(r3b.status));

  await page.screenshot({ path: `${process.argv[2] || "/tmp"}/aprobaciones.png`, fullPage: true });
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
