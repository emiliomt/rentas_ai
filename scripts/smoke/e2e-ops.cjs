// Prueba de humo del paso 4 (dashboard, cobranza, gastos, incidencias) contra el Supabase simulado.
const { chromium, devices } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
const OUT = process.argv[2] || "/tmp";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);

// ---- fechas (misma zona que la app)
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";
const m1 = (() => { const [y, m] = m0.split("-").map(Number); return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}-01`; })();

// ---- archivos de prueba
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const png = (n) => { const p = path.join(OUT, `foto-${n}.png`); fs.writeFileSync(p, Buffer.from(PNG_B64, "base64")); return p; };
const FALSO = path.join(OUT, "falso.png"); fs.writeFileSync(FALSO, "<html>no soy una imagen</html>");

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}
const enviar = (page, t) => page.getByRole("button", { name: t }).click();
const sinNativa = (page) => page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));

(async () => {
  // ---------- datos de partida ----------
  const prop = await post("propietarios", { nombre: "Dueña Demo", email: "duena@demo.anzu.test", comision_pct: 5 });
  const casa = await post("propiedades", { nombre: "Colotlán", direccion: "Calle 1", ciudad: "Colotlán", propietario_id: prop.id });
  const u1 = await post("unidades", { propiedad_id: casa.id, identificador: "Casa 1", estado: "vacia" });
  const u2 = await post("unidades", { propiedad_id: casa.id, identificador: "Casa 2", estado: "vacia" });
  const u3 = await post("unidades", { propiedad_id: casa.id, identificador: "Casa 3", estado: "vacia" });
  const i1 = await post("inquilinos", { nombre: "Ana Morosa" });
  const i2 = await post("inquilinos", { nombre: "Beto Puntual" });
  const c1 = await post("contratos", { unidad_id: u1.id, inquilino_id: i1.id, renta_mensual: 8000, deposito: 8000, dia_pago: 5, fecha_inicio: suma(hoy, -300), fecha_fin: suma(hoy, -5), estado: "activo" });
  const c2 = await post("contratos", { unidad_id: u2.id, inquilino_id: i2.id, renta_mensual: 6000, deposito: 6000, dia_pago: 10, fecha_inicio: suma(hoy, -300), fecha_fin: suma(hoy, 30), estado: "activo" });
  const cg1m0 = await post("cargos", { contrato_id: c1.id, periodo: m0, monto: 8000, vence: suma(hoy, 5) });
  await post("cargos", { contrato_id: c1.id, periodo: m1, monto: 8000, vence: suma(m1, 4) });
  await post("cargos", { contrato_id: c2.id, periodo: m0, monto: 6000, vence: suma(hoy, 9) });
  const base = await estado();
  ok("datos de partida: Casa 3 vacía y las otras rentadas", base.db.unidades.filter((u) => u.estado === "vacia").length === 1);
  ok("cargo del mes pasado sin pagar quedó vencido", base.db.cargos.some((c) => c.periodo === m1 && c.estado === "vencido"));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX", deviceScaleFactor: 2 });
  ctx.on("dialog", (d) => d.accept());
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- Dashboard ----------
  await page.goto(B + "/admin");
  ok("dashboard: rentas esperadas del mes", await vis(page.getByText("$14,000.00").first()));
  ok("dashboard: 0 % cobrado", await vis(page.getByText("0 % cobrado")));
  ok("dashboard: 1 moroso con atraso en días", (await vis(page.getByRole("link", { name: /Morosos/ }).getByText("1"))) && (await vis(page.getByText(/\d+ d de atraso/))));
  ok("dashboard: contrato ya vencido y próximo a vencer", (await vis(page.getByText("Vencido hace 5 d"))) && (await vis(page.getByText("30 d", { exact: true }))));
  ok("dashboard: 1 unidad vacía con atajo a nuevo contrato", await vis(page.locator(`a[href="/admin/contratos/nuevo?unidad=${u3.id}"]`)));
  await page.screenshot({ path: path.join(OUT, "ops-dashboard-movil.png"), fullPage: true });

  // ---------- Cobranza ----------
  await page.goto(B + "/admin/cobranza");
  ok("cobranza: dos cargos del mes", (await page.locator("ul a").count()) === 2);
  ok("cobranza: totales del mes", (await vis(page.getByText("Esperado"))) && (await vis(page.getByText("$14,000.00").first())));
  await page.getByRole("link", { name: "Mes anterior" }).click(); await page.waitForURL(/mes=/);
  ok("cobranza: mes anterior muestra el vencido con días de atraso", await vis(page.getByText(/Vencido · \d+ d/)));
  await page.goto(B + `/admin/cobranza?mes=${m0.slice(0, 7)}&estado=vencido`);
  ok("cobranza: filtro por estado vacío en el mes actual", await vis(page.getByText("Sin cargos con ese filtro.")));
  await page.goto(B + "/admin/cobranza?mes=2030-02");
  ok("cobranza: mes sin cargos explica el cron", await vis(page.getByText(/Se generan automáticamente el día 1/)));
  await page.goto(B + `/admin/cobranza?mes=${m0.slice(0, 7)}`); await page.screenshot({ path: path.join(OUT, "ops-cobranza-movil.png") });

  // ---------- Registrar pago ----------
  await page.goto(B + `/admin/cobranza/${cg1m0.id}`);
  ok("cargo: monto sugerido = saldo", (await page.inputValue("#campo-monto")) === "8000.00");
  await sinNativa(page);
  await page.fill("#campo-monto", "8,000.01"); await enviar(page, "Registrar pago");
  ok("pago: no puede exceder el saldo", await vis(page.getByText(/Excede el saldo del cargo/)));
  await page.fill("#campo-monto", "100"); await page.fill("#campo-fecha", suma(hoy, 1)); await enviar(page, "Registrar pago");
  ok("pago: la fecha no puede ser futura", await vis(page.getByText("La fecha no puede ser futura")));
  await page.fill("#campo-fecha", hoy); await page.fill("#campo-monto", "3000");
  await page.setInputFiles("#campo-comprobante", FALSO); await enviar(page, "Registrar pago");
  ok("pago: comprobante falso rechazado y no se registra", (await vis(page.getByText(/Tipo de archivo no permitido/))) && (await estado()).db.pagos.length === 0);
  await page.setInputFiles("#campo-comprobante", png("comp1")); await enviar(page, "Registrar pago");
  await page.waitForURL(/ok=pago$/);
  ok("pago parcial: aviso, estado Parcial y saldo", (await vis(page.getByText("Pago registrado."))) && (await vis(page.getByText("Parcial").first())) && (await vis(page.getByText("$5,000.00").first())));
  let st = await estado();
  ok("pago parcial: comprobante en carpeta de la unidad", st.storage.some((p) => p.startsWith(`comprobantes/${u1.id}/pagos/`) && p.endsWith(".png")));
  ok("pago parcial: el cargo quedó parcial en la base", st.db.cargos.find((c) => c.id === cg1m0.id).estado === "parcial");
  ok("pago: enlace al comprobante visible", await vis(page.getByRole("link", { name: "comprobante" })));
  await page.fill("#campo-monto", "5000"); await page.setInputFiles("#campo-comprobante", []); await page.selectOption("#campo-metodo", "efectivo"); await enviar(page, "Registrar pago");
  await page.waitForURL(/ok=pago$/);
  ok("pago final: cargo pagado y sin formulario", (await vis(page.getByText("Este cargo está pagado por completo."))) && (await page.locator("#campo-monto").count()) === 0);
  // Quita específicamente el pago que tiene comprobante (el parcial de $3,000).
  await page.locator("li", { has: page.getByRole("link", { name: "comprobante" }) }).getByRole("button", { name: "Quitar" }).click(); await page.waitForURL(/pago-eliminado/);
  st = await estado();
  ok("eliminar pago: aviso y su comprobante se borra del storage", (await vis(page.getByText("Pago eliminado."))) && !st.storage.some((p) => p.includes("/pagos/")));
  ok("eliminar pago: queda el de $5,000 y el cargo pasa a Parcial", st.db.pagos.length === 1 && Number(st.db.pagos[0].monto) === 5000 && st.db.cargos.find((c) => c.id === cg1m0.id).estado === "parcial");
  await page.goto(B + "/admin"); 
  ok("dashboard refleja lo cobrado", !(await page.getByText("0 % cobrado").count()));

  // ---------- Gastos ----------
  await page.goto(B + "/admin/gastos");
  ok("gastos: mes vacío con llamada a la acción", await vis(page.getByText(/Sin gastos en/)));
  await page.getByRole("link", { name: "+ Gasto" }).click();
  ok("gasto: fecha por defecto = hoy y 'se cobra' marcado", (await page.inputValue("#campo-fecha")) === hoy && (await page.isChecked("#campo-cobrar_a_propietario")));
  await sinNativa(page); await enviar(page, "Guardar gasto");
  ok("gasto: errores en español", (await vis(page.getByText("Selecciona la unidad"))) && (await vis(page.getByText("Describe el gasto"))));
  await page.selectOption("#campo-unidad_id", { index: 1 }); await page.fill("#campo-concepto", "Reparación de boiler");
  await page.fill("#campo-monto", "1,850.50"); await page.fill("#campo-fecha", suma(hoy, 3)); await enviar(page, "Guardar gasto");
  ok("gasto: fecha futura rechazada", await vis(page.getByText("La fecha no puede ser futura")));
  await page.fill("#campo-fecha", hoy); await page.setInputFiles("#campo-comprobante", FALSO); await enviar(page, "Guardar gasto");
  ok("gasto: comprobante falso rechazado", (await vis(page.getByText(/Tipo de archivo no permitido/))) && (await estado()).db.gastos.length === 0);
  await page.setInputFiles("#campo-comprobante", png("gasto1")); await page.fill("#campo-proveedor", "Plomería Demo");
  await page.screenshot({ path: path.join(OUT, "ops-gasto-nuevo-movil.png"), fullPage: true });
  await enviar(page, "Guardar gasto"); await page.waitForURL(/\/admin\/gastos\?ok=creado/);
  ok("gasto: guardado con aviso, total y etiqueta Cobrable", (await vis(page.getByText("Gasto guardado."))) && (await vis(page.getByText("$1,850.50").first())) && (await vis(page.getByText("Cobrable"))));
  st = await estado();
  ok("gasto: comprobante en carpeta de la unidad y monto normalizado", st.db.gastos[0].monto === 1850.5 && st.storage.some((p) => p.startsWith(`comprobantes/${st.db.gastos[0].unidad_id}/gastos/`)));
  // segundo gasto: absorbe Anzu y sin comprobante
  await page.goto(B + "/admin/gastos/nuevo");
  await page.selectOption("#campo-unidad_id", { index: 2 }); await page.fill("#campo-concepto", "Visita de inspección"); await page.fill("#campo-monto", "400");
  await page.selectOption("#campo-categoria", "otro"); await page.uncheck("#campo-cobrar_a_propietario"); await enviar(page, "Guardar gasto");
  await page.waitForURL(/ok=creado/);
  ok("gasto: 'Absorbe Anzu' y 'Sin comprobante'", (await vis(page.getByText("Absorbe Anzu"))) && (await vis(page.getByText("Sin comprobante"))));
  ok("gastos: total $2,250.50 y cobrable $1,850.50", (await vis(page.getByText("$2,250.50"))) && (await vis(page.getByText("$1,850.50").first())));
  await page.goto(B + `/admin/gastos?categoria=otro&mes=${hoy.slice(0, 7)}`);
  ok("gastos: filtro por categoría", (await vis(page.getByText("Visita de inspección"))) && !(await page.getByText("Reparación de boiler").count()));
  await page.goto(B + "/admin/gastos"); await page.getByText("Reparación de boiler").click();
  ok("gasto: al editar la unidad es de solo lectura", await page.locator("#campo-unidad_id").isDisabled());
  await page.fill("#campo-monto", "1900"); await page.setInputFiles("#campo-comprobante", png("gasto2")); await enviar(page, "Guardar");
  ok("gasto: edición con nuevo comprobante reemplaza al anterior", (await vis(page.getByText("Cambios guardados."))) && (await estado()).storage.filter((p) => p.includes("/gastos/")).length === 1);
  await page.getByRole("button", { name: "Eliminar", exact: true }).click(); await page.waitForURL(/ok=eliminado/);
  ok("gasto: eliminar borra su comprobante", (await vis(page.getByText("Gasto eliminado."))) && (await estado()).storage.filter((p) => p.includes("/gastos/")).length === 0);

  // ---------- Incidencias ----------
  await page.goto(B + "/admin/incidencias");
  ok("incidencias: sin abiertas", await vis(page.getByText(/No hay incidencias abiertas/)));
  await page.getByRole("link", { name: "+ Incidencia" }).click();
  await page.selectOption("#campo-unidad_id", { index: 1 }); await page.fill("#campo-descripcion", "Fuga en cocina"); await page.selectOption("#campo-prioridad", "urgente");
  await page.setInputFiles("#campo-fotos", [1, 2, 3, 4, 5, 6].map((n) => png("f" + n))); await enviar(page, "Registrar incidencia");
  ok("incidencia: máximo 5 fotos por envío y no se crea", (await vis(page.getByText(/Máximo 5 fotos/))) && (await estado()).db.incidencias.length === 0);
  await page.setInputFiles("#campo-fotos", [png("g1"), FALSO]); await enviar(page, "Registrar incidencia");
  ok("incidencia: una foto inválida cancela todo (sin huérfanos)", (await vis(page.getByText(/Tipo de archivo no permitido/))) && (await estado()).db.incidencias.length === 0 && !(await estado()).storage.some((p) => p.startsWith("incidencias/")));
  await page.setInputFiles("#campo-fotos", [png("g1"), png("g2")]); await enviar(page, "Registrar incidencia");
  await page.waitForURL(/\/admin\/incidencias\/[0-9a-f-]{36}\?ok=creada/);
  const incId = page.url().split("/").pop().split("?")[0];
  ok("incidencia: creada con aviso, estado Abierta y 2 fotos", (await vis(page.getByText("Incidencia registrada."))) && (await page.locator("img[alt^='Foto']").count()) === 2);
  await page.screenshot({ path: path.join(OUT, "ops-incidencia-movil.png"), fullPage: true });
  await page.getByRole("button", { name: "Quitar" }).first().click(); await page.waitForTimeout(800);
  ok("incidencia: quitar foto la borra del storage", (await page.locator("img[alt^='Foto']").count()) === 1 && (await estado()).storage.filter((p) => p.startsWith("incidencias/")).length === 1);
  await page.selectOption("#campo-estado", "en_proceso"); await enviar(page, "Guardar");
  ok("incidencia: pasa a En proceso", await vis(page.getByText("Cambios guardados.")));
  await page.goto(B + "/admin/incidencias");
  ok("incidencias: lista abiertas con prioridad", (await vis(page.getByText("Fuga en cocina"))) && (await vis(page.getByText("Urgente"))));
  await page.goto(B + "/admin/incidencias/" + incId); await page.selectOption("#campo-estado", "resuelta"); await enviar(page, "Guardar");
  await vis(page.getByText("Cambios guardados.")); await page.reload();
  st = await estado();
  ok("incidencia: al resolver se fija la fecha de resolución", st.db.incidencias[0].resuelta_en === hoy && (await vis(page.getByText(/resuelta \d/))));
  await page.goto(B + "/admin/incidencias"); ok("incidencia resuelta sale de Abiertas", await vis(page.getByText(/No hay incidencias abiertas/)));
  await page.goto(B + "/admin/incidencias?vista=cerradas"); ok("y aparece en Resueltas y cerradas", await vis(page.getByText("Fuga en cocina")));
  await page.goto(B + "/admin/incidencias/" + incId); await page.selectOption("#campo-estado", "abierta"); await enviar(page, "Guardar"); await page.waitForTimeout(600);
  ok("reabrir limpia la fecha de resolución", (await estado()).db.incidencias[0].resuelta_en === null);
  await page.getByRole("button", { name: "Eliminar", exact: true }).click(); await page.waitForURL(/\/admin\/incidencias$/);
  ok("eliminar incidencia borra sus fotos", (await estado()).db.incidencias.length === 0 && !(await estado()).storage.some((p) => p.startsWith("incidencias/")));

  // ---------- Dashboard con incidencia y escritorio ----------
  const d = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-MX" });
  const p2 = await d.newPage(); await login(p2, "admin@demo.anzu.test", "demo-anzu-2026");
  await p2.goto(B + "/admin"); await p2.screenshot({ path: path.join(OUT, "ops-dashboard-escritorio.png"), fullPage: true });

  // ---------- Propietario no ve ni entra a operaciones ----------
  const o = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" });
  const p3 = await o.newPage(); await login(p3, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  for (const r of ["/admin/cobranza", "/admin/gastos/nuevo", "/admin/incidencias"]) { await p3.goto(B + r); ok(`propietario no entra a ${r}`, new URL(p3.url()).pathname === "/portal"); }

  // ---------- Fase 1: registro de acciones y escritura solo por funciones ----------
  const fin = await estado();
  const tipos = new Set(fin.db.action_log.map((a) => a.action_type));
  ok("action_log: pago, gasto e incidencia registrados", ["payment_registered", "payment_deleted", "expense_registered", "incident_created"].every((t) => tipos.has(t)));
  ok("action_log: actor humano con minutos", fin.db.action_log.filter((a) => a.action_type === "payment_registered").every((a) => a.actor_type === "human" && a.minutes > 0));
  const dir = await fetch(M + "/rest/v1/pagos", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + "x.eyJzdWIiOiJ4In0.y" }, body: "{}" });
  ok("escritura directa en pagos rechazada (403)", dir.status === 403);
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
