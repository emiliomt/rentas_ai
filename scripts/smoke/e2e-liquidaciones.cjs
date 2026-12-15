// Prueba de humo del paso 5 (liquidaciones y PDF) contra el Supabase simulado. Requiere `pdftotext` (poppler) para leer el PDF.
const { chromium, devices } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
const OUT = process.argv[2] || "/tmp";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";
const mAnt = (iso) => { const [y, m] = iso.split("-").map(Number); return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}-01`; };
const m1 = mAnt(m0);
const mes = (iso) => iso.slice(0, 7);

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}
const enviar = (page, t) => page.getByRole("button", { name: t, exact: true }).click();
const sinNativa = (page) => page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));
const pdfTexto = (archivo) => execFileSync("pdftotext", ["-layout", archivo, "-"]).toString();

(async () => {
  // ---------- datos: dos propietarios ----------
  const A = await post("propietarios", { nombre: "Dueña Demo", email: "a@demo.anzu.test", rfc: "XAXX010101000", clabe: "032180000118359719", comision_pct: 5 });
  const Bp = await post("propietarios", { nombre: "Dueño Dos", email: "b@demo.anzu.test", comision_pct: 4.5 });
  const pa = await post("propiedades", { nombre: "Colotlán", direccion: "x", ciudad: "x", propietario_id: A.id });
  const pb = await post("propiedades", { nombre: "Torre MTY", direccion: "x", ciudad: "x", propietario_id: Bp.id });
  const u1 = await post("unidades", { propiedad_id: pa.id, identificador: "Casa 1", estado: "vacia" });
  const u2 = await post("unidades", { propiedad_id: pa.id, identificador: "Casa 2", estado: "vacia" });
  const u3 = await post("unidades", { propiedad_id: pb.id, identificador: "Depto 101", estado: "vacia" });
  const inq = await post("inquilinos", { nombre: "Inquilino Demo" });
  const mk = async (u, renta, dia) => post("contratos", { unidad_id: u.id, inquilino_id: inq.id, renta_mensual: renta, deposito: renta, dia_pago: dia, fecha_inicio: suma(m1, -200), fecha_fin: suma(hoy, 200), estado: "activo" });
  const c1 = await mk(u1, 8000, 5), c2 = await mk(u2, 6000, 10), c3 = await mk(u3, 10000, 3);
  const cargo = (c, periodo, monto, dia) => post("cargos", { contrato_id: c.id, periodo, monto, vence: suma(periodo, dia - 1) });
  const k1 = await cargo(c1, m1, 8000, 5), k2 = await cargo(c2, m1, 6000, 10), k3 = await cargo(c3, m1, 10000, 3), k3b = await cargo(c3, m0, 10000, 3);
  const pago = (k, monto, fecha) => post("pagos", { cargo_id: k.id, monto, fecha, metodo: "spei" });
  await pago(k1, 8000, suma(m1, 4)); await pago(k2, 6000, suma(m1, 9));             // A: 14,000
  await pago(k3, 1000, suma(m1, 2));                                                // B: 1,000 (resto sin cobrar)
  await pago(k3b, 10000, hoy);                                                      // B: mes en curso
  const gasto = (u, concepto, monto, fecha, cobrar) => post("gastos", { unidad_id: u.id, concepto, categoria: "mantenimiento", monto, fecha, cobrar_a_propietario: cobrar });
  await gasto(u1, "Reparación de boiler", 1850.5, suma(m1, 11), true);              // A: cobrable
  await gasto(u2, "Visita de inspección", 400, suma(m1, 14), false);                // A: la absorbe Anzu
  await gasto(u3, "Pintura de depto", 3000, suma(m1, 6), true);                     // B: genera saldo negativo

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX", deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  ctx.on("dialog", (d) => d.accept());
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- lista ----------
  await page.goto(B + "/admin/liquidaciones");
  ok("lista: por defecto el mes anterior", await vis(page.locator(`nav[data-mes="${m1}"]`)));
  ok("lista: ambos propietarios con «Generar»", (await page.getByRole("button", { name: "Generar" }).count()) === 2);

  // ---------- A: generar ----------
  await page.locator("li", { hasText: "Dueña Demo" }).getByRole("button", { name: "Generar" }).click();
  await page.waitForURL(/\/admin\/liquidaciones\/[0-9a-f-]{36}\?ok=generada/);
  const idA = page.url().split("/").pop().split("?")[0];
  const neto = () => page.getByTestId("neto").innerText();
  ok("A: cobrado, comisión 5 %, gastos y neto", (await vis(page.getByText("$14,000.00").first())) && (await vis(page.getByText("− $700.00"))) && (await vis(page.getByText("− $1,850.50"))) && (await neto()) === "$11,449.50", await neto());
  ok("A: lista 2 cobros y solo el gasto atribuible (no el que absorbe Anzu)", (await vis(page.getByText("Rentas cobradas (2)"))) && (await vis(page.getByText("Gastos atribuibles (1)"))) && !(await page.getByText("Visita de inspección").count()));
  ok("A: indica la CLABE a dispersar (terminación)", await vis(page.getByText("terminación 9719")));
  await page.screenshot({ path: path.join(OUT, "liq-detalle-movil.png"), fullPage: true });

  // un gasto nuevo después del cálculo → desactualizada
  await gasto(u1, "Gasto tardío", 300, suma(m1, 20), true);
  await page.reload();
  ok("A: aviso de movimientos nuevos tras el cálculo", await vis(page.getByText(/movimientos nuevos o cambios/)));
  await sinNativa(page); await page.fill("#campo-referencia_pago", "SPEI-0001"); await enviar(page, "Marcar como pagada");
  ok("A: no se puede cerrar un borrador desactualizado", await vis(page.getByText(/desactualizada/)));
  await page.getByRole("button", { name: "Recalcular" }).click(); await page.waitForURL(/ok=recalculada/);
  ok("A: recalcular actualiza el neto a $11,149.50 y quita el aviso", (await neto()) === "$11,149.50" && !(await page.getByText(/movimientos nuevos o cambios/).count()));

  // ---------- A: cerrar ----------
  await sinNativa(page); await page.fill("#campo-fecha_pago", suma(hoy, 1)); await enviar(page, "Marcar como pagada");
  ok("A: la fecha de pago no puede ser futura", await vis(page.getByText("La fecha no puede ser futura")));
  await page.fill("#campo-fecha_pago", hoy); await page.fill("#campo-referencia_pago", ""); await enviar(page, "Marcar como pagada");
  ok("A: la referencia de la transferencia es obligatoria", await vis(page.getByText(/referencia de la transferencia|Campo requerido/)));
  await page.fill("#campo-fecha_pago", hoy); await page.fill("#campo-referencia_pago", "SPEI-0001"); await page.fill("#campo-monto_transferido", "100"); await enviar(page, "Marcar como pagada");
  ok("A: el monto transferido debe coincidir con el neto", await vis(page.getByText(/no coincide con el neto/)));
  await page.fill("#campo-fecha_pago", hoy); await page.fill("#campo-referencia_pago", "SPEI-0001"); await page.fill("#campo-monto_transferido", "11149.5"); await enviar(page, "Marcar como pagada");
  await page.waitForURL(/ok=pagada/);
  ok("A: muestra monto transferido y referencia", /\$11,149\.50/.test(await page.getByTestId("datos-pago").innerText()) && /SPEI-0001/.test(await page.getByTestId("datos-pago").innerText()));
  ok("A: queda Pagada, con aviso y sin formularios de edición", (await vis(page.getByText("Liquidación marcada como pagada."))) && (await page.locator("#campo-fecha_pago").count()) === 0 && (await page.getByRole("button", { name: "Recalcular" }).count()) === 0);
  let st = await estado();
  ok("A: pagos y gastos incluidos quedaron estampados", st.db.pagos.filter((p) => p.liquidacion_id).length === 2 && st.db.gastos.filter((g) => g.liquidacion_id).length === 2);
  ok("A: el gasto que absorbe Anzu no se estampó", st.db.gastos.find((g) => g.concepto === "Visita de inspección").liquidacion_id == null);
  ok("A: registrado como pagada con fecha", st.db.liquidaciones.find((l) => l.id === idA).estado === "pagada" && st.db.liquidaciones.find((l) => l.id === idA).fecha_pago === hoy
    && st.db.liquidaciones.find((l) => l.id === idA).monto_transferido === 11149.5 && st.db.liquidaciones.find((l) => l.id === idA).referencia_pago === "SPEI-0001");
  ok("A: mensaje al propietario con el enlace firmado al PDF", /^Te depositamos \$11,149\.50 de .+\. Tu estado de cuenta: http:\/\/.+\/api\/estado-cuenta\/.+/.test(await page.getByTestId("mensaje-deposito").inputValue()));
  // «Enviar a la bandeja»: sin teléfono avisa; con teléfono deja un BORRADOR (no se envía)
  await page.getByRole("button", { name: "Enviar a la bandeja" }).click();
  ok("depósito → bandeja: sin teléfono del propietario avisa", await vis(page.getByText(/no tiene un teléfono válido/)));
  await fetch(`${M}/rest/v1/propietarios?id=eq.${A.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ telefono: "81 1234 5678" }) });
  await page.getByRole("button", { name: "Enviar a la bandeja" }).click(); await page.waitForURL(/\/admin\/recordatorios\?ok=borradores/);
  const stM = await estado(); const bd = stM.db.outbound_messages.find((m) => m.plantilla === "deposito_liquidacion");
  ok("depósito → bandeja: queda como borrador al teléfono del propietario, con el enlace firmado", bd && bd.estado === "borrador" && bd.destinatario === "528112345678" && /\/api\/estado-cuenta\//.test(bd.cuerpo));
  await page.goto(B + `/admin/liquidaciones/${idA}`);
  const enlaceDep = (/http:\/\/\S+\/api\/estado-cuenta\/\S+/.exec(await page.getByTestId("mensaje-deposito").inputValue()) || [])[0];
  const rPdf = await fetch(enlaceDep, { redirect: "manual" });
  ok("enlace firmado: abre el PDF sin sesión", rPdf.status === 200 && /pdf/.test(rPdf.headers.get("content-type")) && (await rPdf.arrayBuffer()).byteLength > 1000, String(rPdf.status));
  const rMal = await fetch(enlaceDep.slice(0, -3) + "AAA", { redirect: "manual" });
  ok("enlace firmado alterado: 404", rMal.status === 404, String(rMal.status));

  // congelamiento visto desde la UI
  const gastoLiquidado = st.db.gastos.find((g) => g.concepto === "Reparación de boiler");
  await page.goto(B + `/admin/gastos/${gastoLiquidado.id}`);
  ok("gasto liquidado: solo lectura con aviso", (await vis(page.getByText(/ya fue incluido en una liquidación pagada/))) && (await page.locator("#campo-monto").count()) === 0);
  await page.goto(B + `/admin/cobranza/${k1.id}`);
  ok("pago liquidado: etiqueta «Liquidado» y sin botón para quitarlo", (await vis(page.getByText("Liquidado"))) && (await page.getByRole("button", { name: "Quitar" }).count()) === 0);

  // lista: ya no ofrece Generar para A
  await page.goto(B + `/admin/liquidaciones?mes=${mes(m1)}`);
  ok("lista: A aparece Pagada y B sigue con «Generar»", (await vis(page.locator("li", { hasText: "Dueña Demo" }).getByText(/Pagada/))) && (await page.getByRole("button", { name: "Generar" }).count()) === 1);

  // ---------- PDF de A (pagada) ----------
  const r = await page.request.get(`${B}/api/liquidaciones/${idA}/pdf`);
  const buf = await r.body();
  const archivoA = path.join(OUT, "estado-cuenta-A.pdf"); fs.writeFileSync(archivoA, buf);
  ok("PDF: 200, application/pdf, archivo adjunto con nombre seguro", r.status() === 200 && r.headers()["content-type"] === "application/pdf" && /filename="estado-de-cuenta-Duena_Demo-\d{4}-\d{2}\.pdf"/.test(r.headers()["content-disposition"] ?? ""), `${r.status()} ${r.headers()["content-disposition"]}`);
  ok("PDF: firma %PDF- y sin caché", buf.subarray(0, 5).toString() === "%PDF-" && r.headers()["cache-control"] === "private, no-store");
  const t = pdfTexto(archivoA);
  ok("PDF: título, propietario y RFC", /Estado de cuenta/.test(t) && /Dueña Demo/.test(t) && /RFC XAXX010101000/.test(t), t.slice(0, 300));
  ok("PDF: acentos y conceptos (Reparación, Colotlán)", /Reparación de boiler/.test(t) && /Colotlán/.test(t));
  ok("PDF: cifras del resumen", /\$14,000\.00/.test(t) && /\$700\.00/.test(t) && /\$2,150\.50/.test(t) && /\$11,149\.50/.test(t), t.slice(-700));
  ok("PDF: «Neto a pagar», pagada, y no es borrador", /Neto a pagar/.test(t) && /Pagada el/.test(t) && !/BORRADOR/.test(t));
  ok("PDF: CLABE solo con terminación", /\*\*\*\* 9719/.test(t) && !/032180000118359719/.test(t));
  ok("PDF: no incluye el gasto que absorbe Anzu", !/Visita de inspección/.test(t));
  execFileSync("pdftoppm", ["-png", "-r", "70", "-f", "1", "-l", "1", archivoA, path.join(OUT, "liq-pdf-A")]);

  // ---------- B: saldo negativo y arrastre ----------
  await page.locator("li", { hasText: "Dueño Dos" }).getByRole("button", { name: "Generar" }).click();
  await page.waitForURL(/ok=generada/);
  const idB1 = page.url().split("/").pop().split("?")[0];
  ok("B: neto negativo = «Saldo a cargo del propietario»", (await vis(page.getByText("Saldo a cargo del propietario").first())) && (await neto()) === "-$2,045.00", await neto());
  ok("B: explica que se descuenta en la siguiente liquidación", await vis(page.getByText(/se descuenta en la siguiente liquidación/)));
  ok("B: el botón dice «Cerrar liquidación» (no hay pago)", await vis(page.getByRole("button", { name: "Cerrar liquidación" })));
  const rb = await page.request.get(`${B}/api/liquidaciones/${idB1}/pdf`);
  const archivoB = path.join(OUT, "estado-cuenta-B-borrador.pdf"); fs.writeFileSync(archivoB, await rb.body());
  const tb = pdfTexto(archivoB);
  ok("PDF de borrador: marcado BORRADOR y saldo a cargo", /BORRADOR/.test(tb) && /Saldo a cargo del propietario/.test(tb) && /-\$2,045\.00/.test(tb), tb.slice(0, 400));
  ok("PDF de borrador: nombre de archivo con «-borrador»", /-borrador\.pdf"/.test(rb.headers()["content-disposition"] ?? ""));

  // generar el mes en curso con el anterior abierto → bloqueado (evita doble conteo)
  await page.goto(B + `/admin/liquidaciones?mes=${mes(m0)}`);
  ok("mes en curso: advierte que solo cuenta lo cobrado hasta hoy", await vis(page.getByText(/mes en curso/)));
  await page.locator("li", { hasText: "Dueño Dos" }).getByRole("button", { name: "Generar" }).click();
  ok("no se genera con una liquidación anterior sin cerrar", (await vis(page.getByText(/liquidación anterior sin cerrar/))) && (await vis(page.getByRole("link", { name: `Ir a ${mes(m1)}` }))));
  // cerrar B de hace un mes y luego generar este mes con arrastre
  await page.goto(B + `/admin/liquidaciones/${idB1}`);
  await page.fill("#campo-fecha_pago", hoy); await enviar(page, "Cerrar liquidación"); await page.waitForURL(/ok=pagada/);
  await page.goto(B + `/admin/liquidaciones?mes=${mes(m0)}`);
  await page.locator("li", { hasText: "Dueño Dos" }).getByRole("button", { name: "Generar" }).click(); await page.waitForURL(/ok=generada/);
  const idB0 = page.url().split("/").pop().split("?")[0];
  ok("B (mes en curso): arrastra el saldo anterior de −$2,045.00", (await vis(page.getByText("Saldo anterior"))) && (await vis(page.getByText("-$2,045.00").first())));
  ok("B (mes en curso): neto = 10,000 − 4.5 % − 2,045 = $7,505.00", (await neto()) === "$7,505.00", await neto());
  st = await estado();
  ok("B (mes en curso): comisión de $450.00 y saldo_anterior guardados", st.db.liquidaciones.find((l) => l.id === idB0).comision === 450 && st.db.liquidaciones.find((l) => l.id === idB0).saldo_anterior === -2045);
  await page.getByRole("button", { name: "Eliminar borrador" }).click(); await page.waitForURL(/\/admin\/liquidaciones$/);
  ok("se puede eliminar un borrador; luego se regenera", (await estado()).db.liquidaciones.every((l) => l.id !== idB0));

  // ---------- generar sin movimientos ----------
  await page.goto(B + `/admin/liquidaciones?mes=${mes(mAnt(mAnt(m1)))}`);
  await page.locator("li", { hasText: "Dueño Dos" }).getByRole("button", { name: "Generar" }).click();
  ok("sin cobros ni gastos pendientes no se genera", await vis(page.getByText(/no tiene cobros ni gastos pendientes/)));

  // ---------- acceso y validaciones ----------
  const sinSesion = await fetch(`${B}/api/liquidaciones/${idA}/pdf`, { redirect: "manual" });
  ok("sin sesión el PDF redirige a /login", sinSesion.status === 307 && (sinSesion.headers.get("location") ?? "").includes("/login"), String(sinSesion.status));
  const malId = await page.request.get(`${B}/api/liquidaciones/no-es-uuid/pdf`);
  ok("id inválido o inexistente → 404", malId.status() === 404 && (await page.request.get(`${B}/api/liquidaciones/00000000-0000-4000-8000-000000000000/pdf`)).status() === 404);
  await page.goto(B + `/admin/liquidaciones?mes=2099-01`);
  ok("mes futuro: se corrige al mes anterior", await vis(page.locator(`nav[data-mes="${m1}"]`)));
  await page.goto(B + "/admin/liquidaciones/no-es-uuid"); ok("detalle con id inválido → 404", await vis(page.getByText("Página no encontrada")));

  const o = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX" });
  const p3 = await o.newPage(); await login(p3, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  await p3.goto(B + "/admin/liquidaciones"); ok("propietario no entra a /admin/liquidaciones", new URL(p3.url()).pathname === "/portal");

  const d = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-MX" });
  const p2 = await d.newPage(); await login(p2, "admin@demo.anzu.test", "demo-anzu-2026");
  await p2.goto(B + `/admin/liquidaciones?mes=${mes(m1)}`); await p2.screenshot({ path: path.join(OUT, "liq-lista-escritorio.png") });

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
