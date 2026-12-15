// Prueba de humo de la Fase 4 (bandeja de mensajes) contra el Supabase simulado: el agente deja borradores, la persona
// aprueba (individual y en lote) y el proveedor dry-run "envía"; envío manual, descarte, sugeridos y permisos.
const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const SVC = { "content-type": "application/json", authorization: "Bearer svc", apikey: "svc" };
const rpcSvc = (fn, body) => fetch(`${M}/rest/v1/rpc/${fn}`, { method: "POST", headers: SVC, body: JSON.stringify(body) });
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";

const esperar = async (fn, t = 8000) => { const f = Date.now() + t; while (Date.now() < f) { if (fn(await estado())) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}

(async () => {
  const prop = await post("propietarios", { nombre: "Dueña Bandeja", email: "db@demo.anzu.test", comision_pct: 5 });
  const casa = await post("propiedades", { nombre: "Casa Mensajes", direccion: "Calle 3", ciudad: "Saltillo", propietario_id: prop.id });
  const mk = async (id, nombre, tel) => {
    const u = await post("unidades", { propiedad_id: casa.id, identificador: id, estado: "vacia" });
    const i = await post("inquilinos", { nombre, telefono: tel });
    const c = await post("contratos", { unidad_id: u.id, inquilino_id: i.id, renta_mensual: 7000, deposito: 7000, dia_pago: 5, fecha_inicio: suma(hoy, -120), fecha_fin: suma(hoy, 240), estado: "activo" });
    const k = await post("cargos", { contrato_id: c.id, periodo: m0, monto: 7000, vence: suma(hoy, -1) }); // atraso de 1 día → sugerido de hoy
    return { u, i, c, k };
  };
  const A = await mk("Casa M1", "Ana Mensajes", "81 1111 1111");
  const Bc = await mk("Casa M2", "Beto Mensajes", "81 2222 2222");
  const C = await mk("Casa M3", "Carla Mensajes", "81 3333 3333");

  // ---------- el agente (n8n) deja borradores ----------
  const q = async (c, txt, key) => (await (await rpcSvc("queue_message", { p_destinatario: c.i.telefono, p_plantilla: "recordatorio_atrasado", p_cuerpo: txt, p_cargo_id: c.k.id, p_dedupe_key: key, p_destinatario_nombre: c.i.nombre, p_actor_id: "cobranza-whatsapp" })).json());
  const idA = await q(A, "Hola Ana, tu renta está atrasada.", "agente:A");
  const idA2 = await q(A, "otro texto", "agente:A");
  const idB = await q(Bc, "Hola Beto, tu renta está atrasada.", "agente:B");
  const idC = await q(C, "Hola Carla, tu renta está atrasada.", "agente:C");
  ok("el agente crea borradores y el dedupe_key evita duplicados", idA === idA2 && idA !== idB, `${idA} ${idA2}`);
  let st = await estado();
  ok("borradores a nombre del agente, sin aprobar", st.db.outbound_messages.every((m) => m.estado === "borrador" && m.creado_por === "agent" && m.creado_por_id === "system:cobranza-whatsapp" && !m.aprobado_por));
  const ap = await rpcSvc("approve_messages", { p_ids: [idA] });
  ok("el agente NO puede aprobar (403)", ap.status === 403, String(ap.status));
  const dir = await fetch(`${M}/rest/v1/outbound_messages?id=eq.${idA}`, { method: "PATCH", headers: SVC, body: JSON.stringify({ estado: "enviado" }) });
  ok("escritura directa en la cola rechazada (403)", dir.status === 403, String(dir.status));
  const od = await (await rpcSvc("list_overdue_charges", {})).json();
  ok("list_overdue_charges devuelve los cargos atrasados con teléfono normalizado", Array.isArray(od) && od.length >= 3 && od.some((r) => r.telefono_wa === "528111111111" && r.dias_atraso === 1));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], locale: "es-MX" });
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  await page.goto(B + "/admin/recordatorios");
  ok("bandeja: aviso de modo prueba", await vis(page.getByText(/Modo prueba:/)));
  ok("bandeja: 3 borradores del agente por aprobar", (await page.locator('li[data-estado="borrador"]').count()) === 3 && (await vis(page.getByText("Agente · cobranza-whatsapp"))));
  ok("cada borrador conserva «Abrir en WhatsApp» (wa.me con el texto)", (await page.locator('li[data-estado="borrador"] a[href^="https://wa.me/52811111"]').count()) === 1);

  // ---------- aprobar uno ----------
  await page.locator('li[data-estado="borrador"]', { hasText: "Ana Mensajes" }).getByRole("button", { name: "Aprobar y enviar" }).click();
  await page.waitForURL(/ok=simulados/);
  ok("aprobar: confirma que fue simulado (no sale WhatsApp)", await vis(page.getByText(/NO salió ningún WhatsApp/)));
  st = await estado();
  const mA = st.db.outbound_messages.find((m) => m.id === idA);
  ok("queda enviado por dry-run, aprobado por la persona", mA.estado === "enviado" && mA.proveedor === "dry-run" && mA.aprobado_por === "u-admin" && !!mA.enviado_at, JSON.stringify(mA));
  ok("aprobación en action_log (humano) y envío del sistema", st.db.action_log.some((a) => a.action_type === "message_approved" && a.actor_type === "human" && a.actor_id === "u-admin") && st.db.action_log.some((a) => a.action_type === "message_sent" && a.actor_id === "system:mensajeria"));
  ok("dry-run no cuenta como recordatorio enviado", st.db.recordatorios_log.length === 0 && !(st.db.cargos.find((c) => c.id === A.k.id).recordatorios_enviados));
  ok("aparece en «Enviados hoy» como Simulado", await vis(page.locator('section[aria-label="Enviados hoy"]').getByText(/Simulado/)));

  // ---------- lote: se desmarca uno ----------
  await page.locator('li[data-estado="borrador"]', { hasText: "Carla Mensajes" }).getByRole("checkbox").uncheck();
  await page.getByRole("button", { name: "Aprobar y enviar marcados" }).click();
  await esperar((x) => x.db.outbound_messages.find((m) => m.id === idB).estado === "enviado");
  st = await estado();
  ok("lote: solo se aprobó y envió el marcado (Beto); Carla sigue en borrador", st.db.outbound_messages.find((m) => m.id === idB).estado === "enviado" && st.db.outbound_messages.find((m) => m.id === idC).estado === "borrador", JSON.stringify(st.db.outbound_messages.map((m) => [m.id.slice(0, 4), m.estado])));

  // ---------- envío manual y descarte ----------
  await page.locator('li[data-estado="borrador"]', { hasText: "Carla Mensajes" }).getByRole("button", { name: "Ya lo envié" }).click();
  await page.waitForURL(/ok=manual/);
  st = await estado();
  const mC = st.db.outbound_messages.find((m) => m.id === idC);
  ok("«Ya lo envié»: enviado manual, y sí cuenta como recordatorio enviado", mC.estado === "enviado" && mC.proveedor === "manual" && st.db.cargos.find((c) => c.id === C.k.id).recordatorios_enviados === 1 && st.db.recordatorios_log.length === 1);

  // ---------- sugeridos de hoy → borradores (persona) ----------
  // un cargo nuevo sin borrador
  const D = await mk("Casa M4", "Diego Mensajes", "81 4444 4444");
  await page.goto(B + "/admin/recordatorios");
  await page.locator('li[data-tipo="atrasado"]', { hasText: "Diego Mensajes" }).getByRole("button", { name: "Crear borrador" }).click();
  await page.waitForURL(/ok=borradores&n=1/);
  st = await estado();
  const mD = st.db.outbound_messages.find((m) => m.cargo_id === D.k.id);
  ok("«Crear borrador»: queda en borrador, creado por una persona, con clave por cargo/tipo/día", mD && mD.estado === "borrador" && mD.creado_por === "human" && mD.dedupe_key === `recordatorio:${D.k.id}:atrasado:${hoy}`, JSON.stringify(mD));
  await page.locator('li[data-estado="borrador"]', { hasText: "Diego Mensajes" }).getByRole("button", { name: "Descartar" }).click();
  await page.waitForURL(/ok=descartado/);
  st = await estado();
  ok("descartar: queda descartado y ya no aparece", st.db.outbound_messages.find((m) => m.id === mD.id).estado === "descartado" && (await page.locator('li[data-estado="borrador"]').count()) === 0);

  // ---------- permisos ----------
  const p2 = await (await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" })).newPage();
  await login(p2, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  await p2.goto(B + "/admin/recordatorios");
  ok("el propietario no entra a la bandeja", new URL(p2.url()).pathname.startsWith("/portal"), p2.url());
  const sin = await fetch(B + "/admin/recordatorios", { redirect: "manual" });
  ok("sin sesión redirige a /login", sin.status === 307 && (sin.headers.get("location") ?? "").includes("/login"));

  await page.screenshot({ path: `${process.argv[2] || "/tmp"}/bandeja.png`, fullPage: true });
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
