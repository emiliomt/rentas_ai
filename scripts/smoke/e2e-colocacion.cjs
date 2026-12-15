// Prueba de humo de la Fase 5 (colocación de inquilinos) contra el Supabase simulado: unidad en colocación,
// aplicante → documentos → evaluación (checklist cumple/no cumple) → decisión humana → contrato → entrega.
const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const patch = (t, filtro, body) => fetch(`${M}/rest/v1/${t}?${filtro}`, { method: "PATCH", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) });
const SVC = { "content-type": "application/json", authorization: "Bearer svc", apikey: "svc" };
const rpcSvc = (fn, body) => fetch(`${M}/rest/v1/rpc/${fn}`, { method: "POST", headers: SVC, body: JSON.stringify(body) });
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const esperar = async (fn, t = 8000) => { const f = Date.now() + t; while (Date.now() < f) { if (fn(await estado())) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}

let pageRef = null;
process.on("unhandledRejection", async (e) => {
  console.log("✘ excepción:", String(e.message ?? e).split("\n")[0]);
  try { const e = await estado(); console.log("STATE:", JSON.stringify(e.db.applicants.map((x) => [x.etapa, x.decidido_por, x.decision_motivo])), JSON.stringify(e.db.action_log.slice(-3))); } catch {}
  try { const id = (await estado()).db.applicants[0].id; console.log("Q:", await (await fetch(`${M}/rest/v1/applicants?select=id,nombre,etapa,unidades(identificador,propiedades(nombre))&id=eq.${id}`)).text()); } catch (x) { console.log(x); }
  try { console.log("URL:", pageRef.url(), "\n", (await pageRef.locator("main").innerText()).slice(0, 2500)); } catch {}
  process.exit(1);
});

(async () => {
  const prop = await post("propietarios", { nombre: "Dueño Colocación", email: "dc@demo.anzu.test", comision_pct: 5 });
  const casa = await post("propiedades", { nombre: "Casa Colocación", direccion: "Calle 5", ciudad: "Saltillo", propietario_id: prop.id });
  const unidad = await post("unidades", { propiedad_id: casa.id, identificador: "Casa C1", estado: "vacia" });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], locale: "es-MX" });
  const page = await ctx.newPage(); pageRef = page; page.setDefaultTimeout(8000);
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- iniciar la colocación ----------
  await page.goto(B + "/admin/colocacion");
  ok("hay entrada «Colocación» en la navegación", await vis(page.getByRole("link", { name: "Colocación" })));
  ok("aviso: decide una persona y no se usan datos protegidos", await vis(page.getByText(/la decisión final la toma una persona/)));
  await page.locator("li", { hasText: "Casa C1" }).getByRole("button", { name: "Iniciar colocación" }).click();
  ok("iniciar colocación: la unidad queda «en_colocacion»", await esperar((x) => x.db.unidades.find((u) => u.id === unidad.id).estado === "en_colocacion"));

  // ---------- alta del aplicante ----------
  await page.goto(B + "/admin/colocacion");
  const sec = page.locator(`section[aria-label*="Casa C1"]`);
  await sec.locator("summary", { hasText: "Agregar aplicante" }).click();
  await page.fill(`#nuevo-${unidad.id}-nombre`, "Laura Aplicante");
  await page.fill(`#nuevo-${unidad.id}-telefono`, "81 5555 0001");
  await page.fill(`#nuevo-${unidad.id}-renta_propuesta`, "10000");
  await sec.getByRole("button", { name: "Agregar" }).click();
  await page.waitForURL(/\/admin\/colocacion\/[0-9a-f-]{36}$/);
  let st = await estado();
  const a1 = st.db.applicants.find((x) => x.nombre === "Laura Aplicante");
  ok("aplicante creado en etapa prospecto, ligado a la unidad", a1 && a1.etapa === "prospecto" && a1.unidad_id === unidad.id && a1.renta_propuesta === 10000, JSON.stringify(a1));
  const url1 = `${B}/admin/colocacion/${a1.id}`;

  // ---------- documentos ----------
  await page.selectOption("#doc-tipo", "comprobante_ingresos");
  await page.setInputFiles("#doc-archivo", { name: "recibos.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByRole("button", { name: "Subir documento" }).click();
  ok("documento subido y registrado (almacenamiento privado, carpeta del aplicante)", await esperar((x) => x.db.applicants.find((y) => y.id === a1.id).documentos.length === 1 && x.storage.some((p) => p.startsWith(`inquilinos/aplicantes/${a1.id}/`))));
  await page.goto(url1);
  ok("el documento aparece en la lista con su tipo", await vis(page.locator('section[aria-label="Documentos"]').getByText("Comprobante de ingresos")));

  // ---------- datos y checklist (ingreso insuficiente) ----------
  await page.fill("#datos-ingreso_mensual_declarado", "25000");
  await page.fill("#datos-empleador", "Empresa Demo");
  await page.fill("#datos-antiguedad_meses", "12");
  await page.selectOption("#datos-buro_resultado", "sin_atrasos");
  await page.fill("#datos-ref1_nombre", "Ref Uno"); await page.fill("#datos-ref1_telefono", "81 1000 0001");
  await page.fill("#datos-ref2_nombre", "Ref Dos"); await page.fill("#datos-ref2_telefono", "81 1000 0002");
  await page.locator('section[aria-label="Datos del aplicante"]').getByRole("button", { name: "Guardar" }).click();
  ok("datos guardados", await esperar((x) => x.db.applicants.find((y) => y.id === a1.id).ingreso_mensual_declarado === 25000 && x.db.applicants.find((y) => y.id === a1.id).referencias.length === 2));
  ok("el formulario no pide edad, estado civil, hijos ni nacionalidad", (await page.getByLabel(/^(edad|estado civil|hijos|nacionalidad)/i).count()) === 0);
  await page.goto(url1);
  const regla = (k) => page.locator(`li[data-regla="${k}"]`);
  ok("checklist: ingreso NO cumple (25,000 < 3 × 10,000)", (await regla("ingreso").getAttribute("data-cumple")) === "false");
  ok("checklist: buró, referencias y antigüedad cumplen", (await regla("buro").getAttribute("data-cumple")) === "true" && (await regla("referencias").getAttribute("data-cumple")) === "true" && (await regla("antiguedad").getAttribute("data-cumple")) === "true");

  // ---------- evaluación → decisión humana ----------
  await page.getByRole("button", { name: "Mover a evaluación" }).click();
  ok("etapa: evaluación", await esperar((x) => x.db.applicants.find((y) => y.id === a1.id).etapa === "evaluacion"));
  await page.goto(url1);
  ok("sin cumplir todo: avisa que hay que justificar", await vis(page.getByText(/No cumple todas las reglas/)));
  await page.getByRole("button", { name: "Aprobar aplicante" }).click();
  ok("aprobar incumpliendo SIN justificación: la base lo rechaza con un mensaje claro", await vis(page.locator('section[aria-label="Decisión"] p[role="alert"]', { hasText: "por qué se aprueba" })) && (await estado()).db.applicants.find((y) => y.id === a1.id).etapa === "evaluacion");
  const agente = await rpcSvc("decide_applicant", { p_id: a1.id, p_decision: "aprobado", p_motivo: "yo" });
  ok("el sistema/agente NO puede decidir (403)", agente.status === 403, String(agente.status));
  await page.fill("#aprobar-motivo", "Ingreso familiar comprobado con el aval");
  await page.getByRole("button", { name: "Aprobar aplicante" }).click();
  ok("aprobado por la persona, con motivo y checklist guardado", await esperar((x) => { const y = x.db.applicants.find((z) => z.id === a1.id); return y.etapa === "aprobado" && y.decidido_por === "u-admin" && y.decision_motivo?.includes("aval") && y.evaluacion_al_decidir?.cumple_todo === false; }));
  st = await estado();
  const lg = st.db.action_log.find((x) => x.action_type === "applicant_approved");
  ok("action_log: aprobación humana con quién aprobó y las reglas", lg && lg.actor_type === "human" && lg.approved_by === "u-admin" && lg.payload.reglas.length === 4, JSON.stringify(lg));

  // ---------- pasar a contrato ----------
  await page.goto(url1);
  ok("aprobado: aparece «Pasar a contrato» con la renta propuesta", await vis(page.locator('section[aria-label="Pasar a contrato"]')) && (await page.inputValue("#convertir-renta_mensual")) === "10000");
  await page.fill("#convertir-dia_pago", "5");
  await page.getByRole("button", { name: "Crear inquilino y contrato" }).click();
  ok("se crearon inquilino y contrato (borrador) y el aplicante pasó a «contrato»", await esperar((x) => { const y = x.db.applicants.find((z) => z.id === a1.id); return y.etapa === "contrato" && !!y.inquilino_id && !!y.contrato_id; }));
  st = await estado();
  const y1 = st.db.applicants.find((z) => z.id === a1.id);
  const con = st.db.contratos.find((c) => c.id === y1.contrato_id), inq = st.db.inquilinos.find((i) => i.id === y1.inquilino_id);
  ok("contrato en borrador con los términos y el inquilino con los datos del aplicante", con.estado === "borrador" && con.renta_mensual === 10000 && con.dia_pago === 5 && con.unidad_id === unidad.id && inq.nombre === "Laura Aplicante" && inq.ingreso_mensual_declarado === 25000 && inq.referencias.length === 2, JSON.stringify([con, inq]));
  ok("la unidad sigue en colocación hasta activar el contrato", st.db.unidades.find((u) => u.id === unidad.id).estado === "en_colocacion");

  // ---------- entrega ----------
  await page.goto(url1);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Registrar entrega de la unidad" }).click();
  ok("entregar sin contrato activo: error claro", await vis(page.getByText(/Activa el contrato antes de registrar la entrega/)));
  await patch("contratos", `id=eq.${con.id}`, { estado: "activo" });
  ok("al activar el contrato la unidad pasa a rentada", await esperar((x) => x.db.unidades.find((u) => u.id === unidad.id).estado === "rentada"));
  await page.goto(url1);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Registrar entrega de la unidad" }).click();
  ok("entrega registrada", await esperar((x) => x.db.applicants.find((z) => z.id === a1.id).etapa === "entregado") && (await estado()).db.action_log.some((x) => x.action_type === "applicant_delivered"));

  // ---------- rechazo (otro aplicante) ----------
  await patch("contratos", `id=eq.${con.id}`, { estado: "terminado" });
  await esperar((x) => x.db.unidades.find((u) => u.id === unidad.id).estado === "vacia");
  await page.goto(B + "/admin/colocacion");
  await page.locator("li", { hasText: "Casa C1" }).getByRole("button", { name: "Iniciar colocación" }).click();
  await esperar((x) => x.db.unidades.find((u) => u.id === unidad.id).estado === "en_colocacion");
  const a2 = await rpcAdmin(page, "create_applicant", { p_unidad: unidad.id, p_nombre: "Mario Rechazado", p_renta_propuesta: 10000 });
  await page.goto(`${B}/admin/colocacion/${a2}`);
  await page.getByRole("button", { name: "Mover a evaluación" }).click();
  await esperar((x) => x.db.applicants.find((z) => z.id === a2).etapa === "evaluacion");
  await page.goto(`${B}/admin/colocacion/${a2}`);
  await page.getByRole("button", { name: "Rechazar" }).click(); // sin motivo: el navegador lo exige (required)
  ok("rechazar exige motivo", (await estado()).db.applicants.find((z) => z.id === a2).etapa === "evaluacion");
  await page.fill('input[name="motivo"]', "No alcanza el ingreso");
  await page.getByRole("button", { name: "Rechazar" }).click();
  ok("rechazado por la persona, con motivo, registrado", await esperar((x) => { const y = x.db.applicants.find((z) => z.id === a2); return y.etapa === "rechazado" && y.decision_motivo === "No alcanza el ingreso" && x.db.action_log.some((l) => l.action_type === "applicant_rejected" && l.approved_by === "u-admin"); }));
  await page.goto(`${B}/admin/colocacion/${a2}`);
  ok("tras decidir ya no se edita ni se vuelve a decidir", (await page.locator('section[aria-label="Decisión"]').count()) === 0 && (await page.locator('section[aria-label="Datos del aplicante"]').count()) === 0);

  // ---------- configuración de reglas ----------
  await page.goto(B + "/admin/configuracion");
  ok("configuración: reglas de colocación editables", await vis(page.getByLabel(/ingreso mínimo/)) && (await page.inputValue("#campo-colocacion_min_referencias")) === "2");

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK");
  process.exit(fails ? 1 : 0);
})();

// Llama una función como la persona administradora (JWT del mock), para armar el escenario sin pasar por la pantalla.
async function rpcAdmin(page, fn, body) {
  const r = await fetch(`${M}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer h." + Buffer.from(JSON.stringify({ sub: "u-admin" })).toString("base64url") + ".s", apikey: "anon" }, body: JSON.stringify(body) });
  return r.json();
}
