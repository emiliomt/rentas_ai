// Prueba de humo de la Fase 2 (rieles de cobro) contra el Supabase simulado: CLABE por contrato, simulador y webhook
// (SPEI exacto, parcial, sin match, duplicado), comprobante de efectivo por verificar (confirmar / rechazar),
// conciliación manual, recordatorio con CLABE y acceso. La app debe arrancar con PAYMENT_WEBHOOK_SECRET.
const { chromium, devices } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac } = require("node:crypto");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
const OUT = process.argv[2] || "/tmp";
const SECRETO = process.argv[3] || "secreto-webhook-0123456789abcdef";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const rpcDb = (fn, body) => fetch(`${M}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const png = (n) => { const p = path.join(OUT, `foto-${n}.png`); fs.writeFileSync(p, Buffer.from(PNG_B64, "base64")); return p; };
const clabe = (n) => { const b = "99900100000" + String(n).padStart(6, "0"); const s = [...b].reduce((t, c, i) => t + ((Number(c) * [3, 7, 1][i % 3]) % 10), 0); return b + ((10 - (s % 10)) % 10); };

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}
const firmar = (cuerpo, s = SECRETO) => "sha256=" + createHmac("sha256", s).update(cuerpo).digest("hex");
const webhook = (obj, s) => { const c = JSON.stringify(obj); return fetch(B + "/api/webhooks/pagos", { method: "POST", headers: { "content-type": "application/json", "x-anzu-signature": firmar(c, s) }, body: c }); };

(async () => {
  // ---------- datos de partida ----------
  const prop = await post("propietarios", { nombre: "Dueña Demo", email: "duena@demo.anzu.test", comision_pct: 5 });
  const casa = await post("propiedades", { nombre: "Colotlán", direccion: "Calle 1", ciudad: "Colotlán", propietario_id: prop.id });
  const mk = async (id, renta, dia, nombre) => {
    const u = await post("unidades", { propiedad_id: casa.id, identificador: id, estado: "vacia" });
    const i = await post("inquilinos", { nombre, telefono: "8112345678" });
    const c = await post("contratos", { unidad_id: u.id, inquilino_id: i.id, renta_mensual: renta, deposito: renta, dia_pago: dia, fecha_inicio: suma(hoy, -120), fecha_fin: suma(hoy, 240), estado: "activo" });
    const k = await post("cargos", { contrato_id: c.id, periodo: m0, monto: renta, vence: suma(hoy, 5) });
    return { u, i, c, k };
  };
  const A = await mk("Casa A", 8000, 5, "Ana Exacta");
  const Bc = await mk("Casa B", 6000, 5, "Beto Parcial");
  const C = await mk("Casa C", 7000, 5, "Carla Efectivo");
  const D = await mk("Casa D", 9000, 5, "Diego SinClabe");
  const H = await mk("Casa H", 5000, 5, "Hugo Hoy");
  const E = await mk("Casa E", 4000, 5, "Elena Excedente");
  // vence hoy → entra a los recordatorios de hoy
  await fetch(`${M}/rest/v1/cargos?id=eq.${H.k.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ vence: hoy }) });
  for (const [x, n] of [[A, 1], [Bc, 2], [C, 3], [H, 4], [E, 5]]) await rpcDb("assign_clabe", { p_contrato_id: x.c.id, p_clabe: clabe(n), p_proveedor: "mock" }); // D se queda sin CLABE

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], locale: "es-MX" });
  ctx.on("dialog", (d) => d.accept());
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- CLABE en la ficha del contrato ----------
  await page.goto(`${B}/admin/contratos/${A.c.id}`);
  ok("ficha del contrato muestra su CLABE", (await page.getByTestId("clabe-contrato").first().textContent())?.trim() === clabe(1));
  await page.goto(`${B}/admin/contratos/${D.c.id}`);
  ok("contrato sin CLABE ofrece «Generar CLABE»", await vis(page.getByRole("button", { name: "Generar CLABE" })));
  await page.getByRole("button", { name: "Generar CLABE" }).click();
  await page.waitForURL(/ok=clabe/);
  const claveD = (await page.getByTestId("clabe-contrato").first().textContent())?.trim() ?? "";
  ok("«Generar CLABE» asigna una CLABE válida (18 dígitos) con aviso", /^\d{18}$/.test(claveD) && (await vis(page.getByText("CLABE asignada."))));
  let st = await estado();
  ok("CLABE única por contrato y registrada en action_log", new Set(st.db.contratos.map((c) => c.clabe_referencia)).size === 6 && st.db.action_log.some((a) => a.action_type === "clabe_assigned" && a.contract_id === D.c.id));

  // ---------- Recordatorio con la CLABE del contrato ----------
  await page.goto(B + "/admin/recordatorios");
  const msg = await page.getByTestId("mensaje").first().textContent();
  ok("recordatorio usa la CLABE del contrato (no los datos globales)", /Paga por SPEI a tu CLABE personal de renta:\s*99900100000000\d{4}/.test(msg ?? ""), msg ?? "");

  // ---------- Simulador: SPEI exacto, parcial, sin match, duplicado ----------
  const simular = async (clabeOpcion, monto, referencia) => {
    await page.goto(B + "/admin/cobranza/simulador");
    await page.selectOption("#campo-clabe", clabeOpcion);
    await page.fill("#campo-monto", String(monto));
    if (referencia) await page.fill("#campo-referencia", referencia);
    await page.getByRole("button", { name: "Simular depósito" }).click();
  };
  await simular(clabe(1), "8000", "SIM-EXACTO");
  ok("SPEI exacto: «Conciliado»", await vis(page.getByText(/Conciliado: el cargo quedó pagado/)));
  st = await estado();
  ok("SPEI exacto: cargo pagado con pago de origen webhook", st.db.cargos.find((c) => c.id === A.k.id).estado === "pagado" && st.db.pagos.some((p) => p.cargo_id === A.k.id && p.origen === "webhook" && p.referencia === "SIM-EXACTO" && p.metodo === "spei"));
  await simular(clabe(1), "8000", "SIM-EXACTO");
  ok("misma referencia: no se duplica", (await vis(page.getByText(/ya se había procesado/))) && (await estado()).db.pagos.filter((p) => p.referencia === "SIM-EXACTO").length === 1);

  await simular(clabe(2), "2500", "SIM-PARCIAL");
  ok("pago parcial: aviso", await vis(page.getByText(/Pago parcial: se aplicó al cargo y queda saldo/)));
  st = await estado();
  const kB = st.db.cargos.find((c) => c.id === Bc.k.id);
  ok("pago parcial: estado 'parcial' con $2,500 pagados", kB.estado === "parcial" && st.db.pagos.filter((p) => p.cargo_id === Bc.k.id).reduce((s, p) => s + p.monto, 0) === 2500, kB.estado);

  await simular("desconocida", "1800", "SIM-SINMATCH");
  ok("sin match: aviso", await vis(page.getByText(/Sin match: no hay contrato con esa CLABE/)));
  st = await estado();
  ok("sin match: no crea pago; queda pendiente de conciliar", !st.db.pagos.some((p) => p.referencia === "SIM-SINMATCH") && st.db.pagos_pendientes.some((p) => p.referencia === "SIM-SINMATCH" && p.tipo === "sin_match" && p.estado === "pendiente"));

  // ---------- Webhook HTTP real (firma) ----------
  const r1 = await webhook({ referencia: "WH-1", clabe: clabe(2), monto: 3500, ordenante: "Beto" });
  const j1 = await r1.json();
  ok("webhook firmado: 200 y conciliado (completa el cargo)", r1.status === 200 && j1.resultado === "conciliado", JSON.stringify(j1));
  ok("webhook: cargo B pagado", (await estado()).db.cargos.find((c) => c.id === Bc.k.id).estado === "pagado");
  const r2 = await webhook({ referencia: "WH-1", clabe: clabe(2), monto: 3500 });
  ok("webhook repetido: 200 con duplicado=true", r2.status === 200 && (await r2.json()).duplicado === true);
  const r3 = await webhook({ referencia: "WH-2", clabe: clabe(2), monto: 100 }, "otro-secreto-de-prueba-0123456789");
  ok("webhook con firma incorrecta: 401", r3.status === 401);
  const r4 = await fetch(B + "/api/webhooks/pagos", { method: "POST", body: "{}" });
  ok("webhook sin firma: 401", r4.status === 401);
  const cuerpoMalo = JSON.stringify({ referencia: "WH-3", clabe: "123", monto: 10 });
  const r5 = await fetch(B + "/api/webhooks/pagos", { method: "POST", headers: { "x-anzu-signature": firmar(cuerpoMalo) }, body: cuerpoMalo });
  ok("webhook con datos inválidos: 400", r5.status === 400);
  const r6 = await webhook({ referencia: "WH-4", clabe: clabe(5), monto: 10000 });
  const j6 = await r6.json();
  ok("webhook de más: aplica el saldo (4,000) y deja 6,000 de excedente pendiente", r6.status === 200 && j6.resultado === "excedente" && j6.aplicado === 4000 && j6.excedente === 6000, JSON.stringify(j6));

  // ---------- Comprobante de efectivo: por verificar → confirmar ----------
  await page.goto(`${B}/admin/cobranza/${H.k.id}`);
  await page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));
  await page.fill("#comp-monto", "5000");
  await page.selectOption("#comp-metodo", "efectivo");
  await page.setInputFiles("#comp-comprobante", png("efectivo-1"));
  await page.getByRole("button", { name: "Enviar a verificación" }).click();
  await page.waitForURL(/ok=comprobante/);
  ok("comprobante de efectivo queda «Por verificar» en el cargo", await vis(page.getByRole("heading", { name: "Por verificar" })));
  st = await estado();
  const kH = st.db.cargos.find((c) => c.id === H.k.id);
  ok("el cargo NO cambia mientras está por verificar", kH.estado !== "pagado" && !st.db.pagos.some((p) => p.cargo_id === H.k.id));
  ok("el comprobante se guardó en la carpeta de la unidad", st.storage.some((p) => p.startsWith(`comprobantes/${H.u.id}/pagos/`)));
  await page.goto(B + "/admin/cobranza");
  ok("Cobranza avisa de comprobantes por verificar y marca el cargo", (await vis(page.getByTestId("aviso-pendientes"))) && (await vis(page.getByText("Por verificar", { exact: true }))));

  await page.goto(B + "/admin/cobranza/pendientes");
  ok("pendientes: aparece el comprobante con enlace al archivo", (await vis(page.getByTestId("por-verificar"))) && (await vis(page.getByRole("link", { name: "ver comprobante" }))));
  await page.getByRole("button", { name: "Confirmar pago" }).first().click();
  await vis(page.getByText("Pago confirmado."));
  st = await estado();
  ok("confirmar: el cargo queda pagado con pago de origen comprobante", st.db.cargos.find((c) => c.id === H.k.id).estado === "pagado" && st.db.pagos.some((p) => p.cargo_id === H.k.id && p.origen === "comprobante" && p.metodo === "efectivo" && p.comprobante_path));
  const conf = st.db.action_log.find((a) => a.action_type === "payment_proof_confirmed");
  ok("action_log registra quién confirmó", !!conf && conf.approved_by === "u-admin" && conf.actor_type === "human", JSON.stringify(conf));

  // ---------- Comprobante rechazado ----------
  await page.goto(`${B}/admin/cobranza/${C.k.id}`);
  await page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));
  await page.fill("#comp-monto", "3000");
  await page.setInputFiles("#comp-comprobante", png("efectivo-2"));
  await page.getByRole("button", { name: "Enviar a verificación" }).click();
  await page.waitForURL(/ok=comprobante/);
  await page.goto(B + "/admin/cobranza/pendientes");
  const tarjeta = page.getByTestId("por-verificar").filter({ hasText: "Carla Efectivo" });
  await tarjeta.getByPlaceholder("Motivo del rechazo").fill("La foto no se lee");
  await tarjeta.getByRole("button", { name: "Rechazar" }).click();
  await vis(page.getByText("Comprobante rechazado."));
  st = await estado();
  const rech = st.db.pagos_pendientes.find((p) => p.cargo_id === C.k.id);
  ok("rechazar: queda rechazado con motivo y sin pago", rech.estado === "rechazado" && rech.motivo === "La foto no se lee" && !st.db.pagos.some((p) => p.cargo_id === C.k.id));
  ok("action_log registra quién rechazó", st.db.action_log.some((a) => a.action_type === "payment_proof_rejected" && a.approved_by === "u-admin"));

  // ---------- Conciliación manual del «sin match» ----------
  await page.goto(B + "/admin/cobranza/pendientes");
  const sm = page.getByTestId("por-conciliar").filter({ hasText: "SIM-SINMATCH" });
  ok("pendientes: el pago sin match se ve con su CLABE y etiqueta", (await vis(sm.getByText("Sin match"))) && (await vis(sm.getByText("999001000000000019"))));
  await sm.locator("select[name=cargo_id]").selectOption({ label: /Casa C/ }).catch(async () => { const v = await sm.locator("select[name=cargo_id] option").evaluateAll((os) => os.find((o) => /Casa C/.test(o.textContent))?.value); await sm.locator("select[name=cargo_id]").selectOption(v); });
  await sm.getByRole("button", { name: "Aplicar" }).click();
  await vis(page.getByText("Pago aplicado al cargo."));
  st = await estado();
  ok("conciliar: crea el pago (origen conciliacion) y cierra el pendiente", st.db.pagos.some((p) => p.cargo_id === C.k.id && p.origen === "conciliacion" && p.monto === 1800) && st.db.pagos_pendientes.find((p) => p.referencia === "SIM-SINMATCH").estado === "asignado");

  // Descartar el excedente del webhook WH-4
  await page.goto(B + "/admin/cobranza/pendientes");
  const ex = page.getByTestId("por-conciliar").filter({ hasText: "WH-4" });
  ok("pendientes: el excedente se ve etiquetado", await vis(ex.getByText("Excedente")));
  await ex.getByPlaceholder(/Motivo/).fill("Devuelto al ordenante");
  await ex.getByRole("button", { name: "Descartar" }).click();
  await vis(page.getByText("Pago descartado."));
  st = await estado();
  ok("descartar: queda con motivo y en action_log", st.db.pagos_pendientes.find((p) => p.referencia === "WH-4").estado === "descartado" && st.db.action_log.some((a) => a.action_type === "pending_payment_discarded" && a.approved_by === "u-admin"));

  // ---------- Escrituras directas y acceso ----------
  const dir = await fetch(M + "/rest/v1/pagos_pendientes", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer x.eyJzdWIiOiJ4In0.y" }, body: "{}" });
  ok("escritura directa en pagos_pendientes rechazada (403)", dir.status === 403);
  const ctx2 = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" });
  const p2 = await ctx2.newPage();
  await login(p2, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  await p2.goto(B + "/admin/cobranza/pendientes");
  ok("el propietario no entra a los pendientes del admin", new URL(p2.url()).pathname.startsWith("/portal"), p2.url());

  await page.screenshot({ path: path.join(OUT, "rieles-pendientes.png"), fullPage: true });
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
