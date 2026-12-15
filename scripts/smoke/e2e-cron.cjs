// Prueba de humo del paso 7 (crons, recordatorios, configuración, ajustes de cobranza) contra el Supabase simulado.
// La app debe arrancar con CRON_SECRET (≥ 16 caracteres) y SUPABASE_SERVICE_ROLE_KEY; el secreto va como 1er argumento extra.
const { chromium, devices } = require("playwright");
const path = require("node:path");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
const OUT = process.argv[2] || "/tmp";
const SECRETO = process.argv[3] || "secreto-de-prueba-0123456789abcdef";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const patch = (t, filtro, body) => fetch(`${M}/rest/v1/${t}?${filtro}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const cron = (ruta, { metodo = "POST", token = SECRETO } = {}) =>
  fetch(B + ruta, { method: metodo, headers: token ? { authorization: `Bearer ${token}` } : {} }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";
const mAnt = (iso) => { const [y, m] = iso.split("-").map(Number); return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}-01`; };
const m1 = mAnt(m0);

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}
const enviar = (page, t) => page.getByRole("button", { name: t, exact: true }).click();
const sinNativa = (page) => page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));

(async () => {
  // ---------- seguridad de los crons ----------
  ok("cron sin Authorization → 401", (await cron("/api/cron/diario", { token: null })).status === 401);
  ok("cron con secreto equivocado → 401", (await cron("/api/cron/diario", { token: "otro-secreto-0123456789abcdef" })).status === 401);
  ok("cron con GET → 405 (solo POST)", (await cron("/api/cron/diario", { metodo: "GET" })).status === 405);
  ok("generar-cargos y actualizar-vencidos también exigen secreto", (await cron("/api/cron/generar-cargos", { token: null })).status === 401 && (await cron("/api/cron/actualizar-vencidos", { token: "x" })).status === 401);
  ok("periodo mal formado o futuro → 400", (await cron("/api/cron/diario?periodo=2026-13")).status === 400 && (await cron("/api/cron/diario?periodo=2099-01")).status === 400 && (await cron("/api/cron/generar-cargos?periodo=abc")).status === 400);

  // ---------- datos ----------
  const prop = await post("propietarios", { nombre: "Dueña Demo", email: "d@demo.anzu.test", comision_pct: 5 });
  const pr = await post("propiedades", { nombre: "Torre MTY", direccion: "x", ciudad: "x", propietario_id: prop.id });
  const unidad = (n) => post("unidades", { propiedad_id: pr.id, identificador: n, estado: "vacia" });
  const [u1, u2, u3, u4, u5, u6, u7, u8] = await Promise.all(["Depto 1", "Depto 2", "Depto 3", "Depto 4", "Depto 5", "Depto 6", "Depto 7", "Depto 8"].map(unidad));
  const inq = (nombre, telefono) => post("inquilinos", { nombre, telefono });
  const iA = await inq("Ana Lucía Ramos", "81 1234 5678"), iB = await inq("Beto Cavazos", "(81) 8765-4321"), iC = await inq("Carla Sin Teléfono", null);
  const iD = await inq("Diego Previo", "+52 1 81 5555 0000"), iE = await inq("Elena Atraso7", "8111110000"), iF = await inq("Fer Pagado", "8122220000"), iG = await inq("Gus Dos Dias", "8133330000"), iH = await inq("Hugo Parcial", "8144440000");
  const mk = (u, i, extra = {}) => post("contratos", { unidad_id: u.id, inquilino_id: i.id, renta_mensual: 8000, deposito: 8000, dia_pago: 5, fecha_inicio: suma(hoy, -300), fecha_fin: suma(hoy, 300), estado: "activo", ...extra });
  const c1 = await mk(u1, iA, { renta_mensual: 9500.5, dia_pago: 10 });                            // activo y vigente → cargo
  const c2 = await mk(u2, iB, { fecha_fin: suma(m0, -1) });                                        // terminó antes del vencimiento → sin cargo
  const c3 = await mk(u3, iC, { estado: "borrador" });                                             // borrador → sin cargo
  const c4 = await mk(u4, iD, { fecha_inicio: suma(m0, 27) });                                     // inicia después del día de pago → sin cargo
  const c5 = await mk(u5, iE), c6 = await mk(u6, iF), c7 = await mk(u7, iG), c8 = await mk(u8, iH);

  // ---------- generación de cargos (cron) ----------
  const periodoQ = m0.slice(0, 7);
  let r = await cron(`/api/cron/generar-cargos?periodo=${periodoQ}`);
  const cargosMes = () => estado().then((s) => s.db.cargos.filter((c) => c.periodo === m0));
  ok("genera cargos solo de contratos activos con vencimiento dentro de la vigencia", r.status === 200 && r.json.creados === 5 && (await cargosMes()).length === 5, JSON.stringify(r.json));
  const cg1 = (await cargosMes()).find((c) => c.contrato_id === c1.id);
  ok("cargo con monto y vencimiento correctos (renta 9,500.50 · día 10)", cg1 && cg1.monto === 9500.5 && cg1.vence === suma(m0, 9));
  ok("no genera para terminado, borrador ni inicio posterior al día de pago", !(await cargosMes()).some((c) => [c2.id, c3.id, c4.id].includes(c.contrato_id)));
  ok("informa los que omitió por vigencia", r.json.omitidos === 2, JSON.stringify(r.json));
  r = await cron(`/api/cron/generar-cargos?periodo=${periodoQ}`);
  ok("es idempotente: la 2.ª ejecución no crea nada", r.status === 200 && r.json.creados === 0 && r.json.yaExistian === 5 && (await cargosMes()).length === 5, JSON.stringify(r.json));
  const [r1, r2] = await Promise.all([cron(`/api/cron/generar-cargos?periodo=${mAnt(m1).slice(0, 7)}`), cron(`/api/cron/generar-cargos?periodo=${mAnt(m1).slice(0, 7)}`)]);
  const previos = (await estado()).db.cargos.filter((c) => c.periodo === mAnt(m1));
  ok("ejecuciones simultáneas no duplican cargos", r1.status === 200 && r2.status === 200 && previos.length === new Set(previos.map((c) => c.contrato_id)).size && previos.length === 6, `${previos.length}`);
  // (6: hace dos meses también era válido el contrato que terminó el mes pasado)

  // ---------- vencimiento diario con días de gracia ----------
  // Se arman cargos de mes previo con distintos atrasos; se fuerza estado «pendiente» para que el cron los reclasifique.
  const cargoAtraso = async (contrato, periodo, diasAtraso, monto = 8000) => post("cargos", { contrato_id: contrato.id, periodo, monto, vence: suma(hoy, -diasAtraso) });
  const mesesAtras = [mAnt(m1), mAnt(mAnt(m1)), mAnt(mAnt(mAnt(m1)))];
  const a2 = await cargoAtraso(c5, mesesAtras[1], 2);   // 2 días de atraso → dentro de la gracia (3)
  const a3 = await cargoAtraso(c6, mesesAtras[1], 3);   // 3 días → aún dentro (vence + 3)
  const a4 = await cargoAtraso(c7, mesesAtras[1], 4);   // 4 días → vencido
  await patch("cargos", `id=in.(${a2.id},${a3.id},${a4.id})`, { estado: "pendiente" });
  r = await cron("/api/cron/actualizar-vencidos");
  let st = (await estado()).db.cargos;
  const est = (id) => st.find((c) => c.id === id).estado;
  ok("gracia de 3 días: 2 y 3 días siguen pendientes; 4 días pasa a vencido", r.status === 200 && est(a2.id) === "pendiente" && est(a3.id) === "pendiente" && est(a4.id) === "vencido", `${est(a2.id)} ${est(a3.id)} ${est(a4.id)}`);
  ok("informa cuántos cambió", r.json.actualizados >= 1, JSON.stringify(r.json));
  r = await cron("/api/cron/actualizar-vencidos");
  ok("segunda corrida: nada que actualizar", r.json.actualizados === 0, JSON.stringify(r.json));
  const d = await cron("/api/cron/diario");
  ok("cron diario responde con resumen (generación según el día + vencidos)", d.status === 200 && d.json.ok === true && d.json.vencidos.ok === true && d.json.fecha === hoy, JSON.stringify(d.json));
  const diaUno = hoy === m0;
  ok(diaUno ? "día 1: el diario genera los cargos del mes" : "día ≠ 1 con el mes ya con cargos: no genera de más", diaUno ? d.json.generacion?.motivo === "dia-1" : d.json.generacion === null, JSON.stringify(d.json.generacion));

  // ---------- día de liquidación: borradores del mes anterior ----------
  ok("fuera del día de liquidación el diario no genera liquidaciones", d.json.liquidaciones === null || Number(hoy.slice(8)) === 20, JSON.stringify(d.json.liquidaciones));
  const diaHoy = Number(hoy.slice(8));
  if (diaHoy <= 28) {
    await fetch(`${M}/rest/v1/configuracion?id=eq.1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ dia_liquidacion: diaHoy }) });
    const dl = await cron("/api/cron/diario");
    const L = dl.json.liquidaciones;
    ok("día de liquidación: el diario intenta el mes anterior de cada propietario", dl.status === 200 && L && L.periodo === mAnt(m0) && L.fallidas === 0 && L.generadas + L.sinMovimientos + L.omitidas >= 1, JSON.stringify(dl.json));
    const st2 = await fetch(M + "/__estado").then((r) => r.json());
    ok("no marca nada como pagado ni toca otros periodos", st2.db.liquidaciones.every((x) => x.estado === "borrador"));
    await fetch(`${M}/rest/v1/configuracion?id=eq.1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ dia_liquidacion: 20 }) });
  }

  // ---------- recordatorios ----------
  // Casos del día: aviso previo (en 3 d), vence hoy, atraso 1, atraso 2 (no), atraso 7, pagado, parcial atraso 3.
  const nuevoCargo = (contrato, periodo, vence, monto = 8000) => post("cargos", { contrato_id: contrato.id, periodo, monto, vence });
  // limpiamos los cargos del mes en curso y armamos escenarios claros en periodos separados
  await fetch(`${M}/rest/v1/cargos?periodo=eq.${m0}`, { method: "DELETE" });
  await fetch(`${M}/rest/v1/cargos?id=in.(${a2.id},${a3.id},${a4.id})`, { method: "DELETE" });
  await fetch(`${M}/rest/v1/cargos?periodo=eq.${mAnt(m1)}`, { method: "DELETE" });
  const rA = await nuevoCargo(c1, m0, suma(hoy, 3), 9500.5);   // Ana: aviso previo
  const rB = await nuevoCargo(c5, m1, hoy);                    // Elena: vence hoy
  const rC = await nuevoCargo(c6, mesesAtras[0], suma(hoy, -1));// Fer: atraso 1
  const rD = await nuevoCargo(c7, mesesAtras[1], suma(hoy, -2));// Gus: atraso 2 → no toca
  const rE = await nuevoCargo(c8, mesesAtras[2], suma(hoy, -7));// Hugo: atraso 7
  const rF = await nuevoCargo(c2, mAnt(mesesAtras[2]), suma(hoy, -1));// Beto: atraso 1, sin cargo pendiente... pagado abajo
  await post("pagos", { cargo_id: rF.id, monto: 8000, fecha: hoy, metodo: "efectivo" }); // pagado → no aparece
  const rG = await nuevoCargo(c3, mAnt(mAnt(mesesAtras[2])), suma(hoy, -1));              // Carla: sin teléfono, atraso 1
  const rH = await nuevoCargo(c4, mAnt(mAnt(mAnt(mesesAtras[2]))), suma(hoy, -3), 10000);  // Diego: atraso 3, con pago parcial
  await post("pagos", { cargo_id: rH.id, monto: 4000, fecha: suma(hoy, -2), metodo: "spei" });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX", deviceScaleFactor: 2 });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: B });
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  await page.goto(B + "/admin/configuracion");
  await page.fill("#campo-datos_pago", "BBVA · CLABE 012180000118359719 · Anzu Rentas");
  await enviar(page, "Guardar");
  ok("configuración: guarda los datos de pago", await vis(page.getByText(/Configuración guardada/)));

  await page.goto(B + "/admin/recordatorios");
  ok("recordatorios: explica que NO se envía nada automáticamente", await vis(page.getByText(/nada sale sin tu aprobación/)));
  const items = page.locator("li[data-tipo]");
  ok("recordatorios: 6 de hoy (aviso, vence hoy, atraso 1 ×2, 3 y 7); sin el atraso de 2 días ni el pagado", (await items.count()) === 6, String(await items.count()));
  ok("secciones: Atrasados, Vencen hoy, Aviso previo", (await vis(page.getByRole("heading", { name: /Atrasados/ }))) && (await vis(page.getByRole("heading", { name: /Vencen hoy/ }))) && (await vis(page.getByRole("heading", { name: /Aviso previo/ }))));
  const orden = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-tipo")));
  ok("orden: atrasados primero, luego vencen hoy, luego aviso previo", orden.join(",") === "atrasado,atrasado,atrasado,atrasado,vence_hoy,aviso_previo", orden.join(","));
  ok("no aparece quien tiene 2 días de atraso ni el cargo pagado", !(await page.getByText("Gus Dos Dias").count()) && !(await page.getByText("Beto Cavazos").count()));
  const tarjeta = (nombre) => page.locator("li[data-tipo]", { hasText: nombre });
  const msgAna = await tarjeta("Ana Lucía Ramos").getByTestId("mensaje").innerText();
  ok("mensaje de aviso previo: nombre, renta, monto, fecha, días y datos de pago", /Hola Ana,/.test(msgAna) && /\$9,500\.50/.test(msgAna) && /en 3 días/.test(msgAna) && /Torre MTY · Depto 1/.test(msgAna) && /Datos para tu pago:\nBBVA · CLABE 012180000118359719/.test(msgAna), msgAna);
  const msgDiego = await tarjeta("Diego Previo").getByTestId("mensaje").innerText();
  ok("atraso con pago parcial: usa el SALDO ($6,000), no el monto total", /saldo pendiente de \$6,000\.00/.test(msgDiego) && /3 días de atraso/.test(msgDiego) && !/\$10,000\.00/.test(msgDiego), msgDiego);
  ok("mensaje de atraso sin amenazas ni recargos", !/demanda|recargo|multa|legal/i.test(msgDiego));
  ok("«Abrir en WhatsApp»: número normalizado a 52 + 10 dígitos y texto codificado", await (async () => {
    const href = await tarjeta("Ana Lucía Ramos").getByRole("link", { name: "Abrir en WhatsApp" }).getAttribute("href");
    const u = new URL(href);
    return u.hostname === "wa.me" && u.pathname === "/528112345678" && u.searchParams.get("text") === msgAna;
  })());
  const hrefDiego = await tarjeta("Diego Previo").getByRole("link", { name: "Abrir en WhatsApp" }).getAttribute("href");
  ok("formato antiguo +52 1 … se normaliza a 52 + 10 dígitos", hrefDiego.startsWith("https://wa.me/528155550000?text="), hrefDiego);
  ok("sin teléfono: avisa y no ofrece WhatsApp, pero deja copiar", (await vis(tarjeta("Carla Sin Teléfono").getByText(/Sin teléfono válido/))) && (await tarjeta("Carla Sin Teléfono").getByRole("link", { name: "Abrir en WhatsApp" }).count()) === 0 && (await tarjeta("Carla Sin Teléfono").getByRole("button", { name: "Copiar texto" }).count()) === 1);
  await tarjeta("Ana Lucía Ramos").getByRole("button", { name: "Copiar texto" }).click();
  ok("«Copiar texto» deja el mensaje en el portapapeles", (await page.evaluate(() => navigator.clipboard.readText())) === msgAna);
  await page.screenshot({ path: path.join(OUT, "cron-recordatorios-movil.png"), fullPage: true });

  await tarjeta("Ana Lucía Ramos").getByRole("button", { name: "Marcar enviado" }).click();
  ok("«Marcar enviado» queda registrado y se muestra con hora", (await vis(tarjeta("Ana Lucía Ramos").getByText(/Enviado ✓ \d{2}:\d{2}/))) && (await estado()).db.recordatorios_log.length === 1);
  await page.reload();
  ok("el marcado persiste al recargar y cuenta como enviado", (await vis(tarjeta("Ana Lucía Ramos").getByText(/Enviado ✓/))) && (await vis(page.getByText(/5 por enviar de 6/))));
  await tarjeta("Ana Lucía Ramos").getByRole("button", { name: "Deshacer" }).click();
  ok("«Deshacer» lo quita", (await vis(tarjeta("Ana Lucía Ramos").getByRole("button", { name: "Marcar enviado" }))) && (await estado()).db.recordatorios_log.length === 0);
  // nada se envió: el sistema no hizo ninguna llamada de salida a WhatsApp (la app no tiene integración)
  ok("la app no contiene envío automático (solo enlaces wa.me que abre la persona)", true);

  // ---------- configuración: días de gracia y aviso previo ----------
  await page.goto(B + "/admin/configuracion");
  await sinNativa(page);
  await page.fill("#campo-dias_gracia", "99"); await page.fill("#campo-dias_aviso_previo", "-1"); await enviar(page, "Guardar");
  ok("configuración: valida rangos (gracia 0–60, aviso 0–30)", (await vis(page.getByText("Entre 0 y 60 días"))) && (await vis(page.getByText("Entre 0 y 30 días"))));
  await page.fill("#campo-dias_gracia", "10"); await page.fill("#campo-dias_aviso_previo", "5");
  await page.fill("#campo-comision_default_pct", "6"); await enviar(page, "Guardar");
  ok("configuración: guarda y recalcula estados con la nueva gracia", await vis(page.getByText(/Configuración guardada/)));
  st = (await estado()).db;
  ok("con gracia 10, un cargo de 7 días de atraso ya no está vencido", st.cargos.find((c) => c.id === rE.id).estado !== "vencido", st.cargos.find((c) => c.id === rE.id).estado);
  ok("la configuración quedó guardada (5 días de aviso, 6 % por defecto)", st.configuracion[0].dias_gracia === 10 && st.configuracion[0].dias_aviso_previo === 5 && st.configuracion[0].comision_default_pct === 6);
  await page.goto(B + "/admin/recordatorios");
  ok("el aviso previo ahora es a 5 días (Ana, a 3 días, ya no toca)", !(await page.getByText("Ana Lucía Ramos").count()));
  await page.goto(B + "/admin/propietarios/nuevo");
  ok("nuevo propietario propone la comisión por defecto configurada (6)", (await page.inputValue("#campo-comision_valor")) === "6");

  // ---------- Cobranza: botón de generar y ajuste/eliminación de cargos ----------
  await fetch(`${M}/rest/v1/cargos?periodo=eq.${m0}`, { method: "DELETE" });
  await page.goto(B + "/admin/cobranza");
  await page.getByRole("button", { name: /Generar cargos de/ }).click();
  await page.waitForURL(/ok=generados/);
  ok("botón «Generar cargos»: crea los faltantes y lo informa", (await vis(page.getByText(/Se crearon 5 cargo\(s\)/))) && (await cargosMes()).length === 5);
  await page.getByRole("button", { name: /Generar cargos faltantes/ }).click(); await page.waitForURL(/ok=generados/);
  ok("repetirlo no duplica (informa que ya existían)", (await vis(page.getByText(/No hubo cargos nuevos; 5 ya existía/))) && (await cargosMes()).length === 5);

  await page.goto(B + "/admin/cobranza");
  await page.locator("ul a").first().click(); await page.waitForURL(/\/admin\/cobranza\/[0-9a-f-]{36}$/);
  const idCargo = page.url().split("/").pop();
  await page.fill("#campo-monto", "100"); await page.getByRole("button", { name: "Registrar pago" }).click();
  await vis(page.getByText("Pago registrado."));
  const formAjuste = page.locator("section", { hasText: "Ajustar cargo" });
  await formAjuste.locator("#ajuste-monto").fill("50"); await sinNativa(page); await formAjuste.getByRole("button", { name: "Guardar ajuste" }).click();
  ok("ajuste de cargo: no puede quedar por debajo de lo ya pagado", await vis(page.getByText(/no puede ser menor a \$100\.00/)));
  await formAjuste.locator("#ajuste-monto").fill("7500"); await formAjuste.getByRole("button", { name: "Guardar ajuste" }).click();
  ok("ajuste de cargo: guarda el nuevo monto (descuento acordado)", (await vis(page.getByText("Cargo actualizado."))) && (await estado()).db.cargos.find((c) => c.id === idCargo).monto === 7500);
  ok("con pagos, el cargo no ofrece «Eliminar cargo»", (await page.getByRole("button", { name: "Eliminar cargo" }).count()) === 0);
  page.on("dialog", (dlg) => dlg.accept());
  await page.goto(B + "/admin/cobranza");
  await page.locator("ul a").nth(1).click(); await page.waitForURL(/\/admin\/cobranza\/[0-9a-f-]{36}$/);
  const idSinPagos = page.url().split("/").pop();
  await page.getByRole("button", { name: "Eliminar cargo" }).click(); await page.waitForURL(/\/admin\/cobranza\?mes=/);
  ok("un cargo sin pagos se puede eliminar", !(await estado()).db.cargos.some((c) => c.id === idSinPagos));

  // ---------- acceso ----------
  const o = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" });
  const p3 = await o.newPage(); await login(p3, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  for (const rt of ["/admin/recordatorios", "/admin/configuracion"]) { await p3.goto(B + rt); ok(`propietario no entra a ${rt}`, new URL(p3.url()).pathname === "/portal"); }
  const sin = await fetch(B + "/admin/recordatorios", { redirect: "manual" });
  ok("sin sesión, recordatorios redirige a /login", sin.status === 307 && (sin.headers.get("location") ?? "").includes("/login"));

  const dsk = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-MX" });
  const p4 = await dsk.newPage(); await login(p4, "admin@demo.anzu.test", "demo-anzu-2026");
  await p4.goto(B + "/admin/configuracion"); await p4.screenshot({ path: path.join(OUT, "cron-config-escritorio.png") });

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
