// Prueba de humo del portal del propietario (paso 6) contra el Supabase simulado (con RLS emulada para propietarios).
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
const MARIA = "a1000000-0000-4000-8000-0000000000a1";

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";
const mAnt = (iso) => { const [y, m] = iso.split("-").map(Number); return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}-01`; };
const m1 = mAnt(m0);

const login = async (page, email, pass) => {
  await page.goto(B + "/login"); await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
};
const enviar = (page, t) => page.getByRole("button", { name: t, exact: true }).click();

(async () => {
  // ---------- datos: María (u-maria) y otro propietario que NO debe ver ----------
  const otro = await post("propietarios", { nombre: "Otro Propietario", email: "otro@demo.anzu.test", comision_pct: 5 });
  await post("propietarios", { id: MARIA, nombre: "María Garza", email: "maria.garza@demo.anzu.test", rfc: "XAXX010101000", comision_pct: 5 });
  const pm = await post("propiedades", { nombre: "Colotlán", direccion: "x", ciudad: "Colotlán", propietario_id: MARIA });
  const po = await post("propiedades", { nombre: "Torre Ajena", direccion: "x", ciudad: "Monterrey", propietario_id: otro.id });
  const uM1 = await post("unidades", { propiedad_id: pm.id, identificador: "Casa 1", estado: "vacia" });
  const uM2 = await post("unidades", { propiedad_id: pm.id, identificador: "Casa 2", estado: "vacia" });
  const uM3 = await post("unidades", { propiedad_id: pm.id, identificador: "Casa 3", estado: "vacia" });
  const uO1 = await post("unidades", { propiedad_id: po.id, identificador: "Depto Ajeno", estado: "vacia" });
  const iA = await post("inquilinos", { nombre: "Ana Inquilina", telefono: "8112345678", email: "ana@secreto.test", aval_texto: "AVAL-CONFIDENCIAL" });
  const iB = await post("inquilinos", { nombre: "Beto Moroso" });
  const iO = await post("inquilinos", { nombre: "Inquilino Ajeno" });
  const mk = (u, i, renta, fin) => post("contratos", { unidad_id: u.id, inquilino_id: i.id, renta_mensual: renta, deposito: renta, dia_pago: 5, fecha_inicio: suma(m1, -200), fecha_fin: fin, estado: "activo" });
  const cA = await mk(uM1, iA, 8000, suma(hoy, 200)), cB = await mk(uM2, iB, 6000, suma(hoy, 30)), cO = await mk(uO1, iO, 99999, suma(hoy, 200));
  const cargo = (c, per, monto, dia) => post("cargos", { contrato_id: c.id, periodo: per, monto, vence: per === m0 ? suma(hoy, 5) : suma(per, dia - 1) });
  const kA1 = await cargo(cA, m1, 8000, 5), kA0 = await cargo(cA, m0, 8000, 5), kB1 = await cargo(cB, m1, 6000, 5), kB0 = await cargo(cB, m0, 6000, 5), kO = await cargo(cO, m0, 99999, 5);
  const pago = (k, monto, fecha) => post("pagos", { cargo_id: k.id, monto, fecha, metodo: "spei", comprobante_path: `${k.id}-secreto.png` });
  await pago(kA1, 8000, suma(m1, 4)); await pago(kA0, 8000, hoy); await pago(kB0, 2000, hoy); await pago(kO, 99999, hoy);
  const gasto = (u, concepto, monto, fecha, cobrar, path) => post("gastos", { unidad_id: u.id, concepto, categoria: "mantenimiento", monto, fecha, cobrar_a_propietario: cobrar, proveedor: "Proveedor Demo", comprobante_path: path ?? null });
  await gasto(uM1, "Reparación de boiler", 1850.5, hoy, true, `${uM1.id}/gastos/boiler.png`);
  await gasto(uM2, "Visita de inspección", 400, hoy, false, null);
  await gasto(uO1, "Gasto ajeno", 7777, hoy, true, `${uO1.id}/gastos/ajeno.png`);
  const inc = (u, d, pr, es, fotos) => post("incidencias", { unidad_id: u.id, descripcion: d, prioridad: pr, estado: es, fecha: suma(hoy, -3), fotos });
  await inc(uM1, "Fuga en cocina", "urgente", "abierta", [`${uM1.id}/foto1.png`]);
  await inc(uM3, "Foco fundido", "baja", "resuelta", []);
  await inc(uO1, "Incidencia ajena", "alta", "abierta", []);
  // liquidación pagada de María, un borrador, y una de otro propietario
  const liq = (prop, per, cob, pct, gas, es, fp) => { const com = Math.round(cob * pct) / 100; return post("liquidaciones", { propietario_id: prop, periodo: per, rentas_cobradas: cob, comision_pct: pct, comision: com, gastos: gas, saldo_anterior: 0, neto: cob - com - gas, estado: es, fecha_pago: fp }); };
  const lPag = await liq(MARIA, mAnt(m1), 14000, 5, 1000, "pagada", suma(m1, 3));
  await liq(MARIA, m1, 8000, 5, 0, "borrador", null);
  await liq(otro.id, mAnt(m1), 55555, 5, 0, "pagada", suma(m1, 3));
  const lAjena = (await estado()).db.liquidaciones.find((l) => l.propietario_id === otro.id);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX", deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  await login(page, "maria.garza@demo.anzu.test", "demo-anzu-2026");

  // ---------- Inicio: unidades ----------
  ok("inicio: aterriza en /portal", new URL(page.url()).pathname === "/portal");
  ok("inicio: sus 3 unidades agrupadas por propiedad", (await vis(page.getByRole("heading", { name: "Colotlán" }))) && (await page.locator("section[aria-label=Colotlán] > ul > li").count()) === 3);
  ok("inicio: no aparecen datos de otro propietario", !(await page.getByText("Torre Ajena").count()) && !(await page.getByText("Depto Ajeno").count()) && !(await page.getByText("Inquilino Ajeno").count()));
  ok("inicio: inquilino y renta de la unidad rentada", (await vis(page.getByText("Ana Inquilina"))) && (await vis(page.getByText("$8,000.00").first())));
  ok("inicio: estados Rentada y Vacía", (await vis(page.getByText("Rentada").first())) && (await vis(page.getByText("Vacía").first())));
  ok("inicio: cobro del mes por unidad (Pagado y Parcial con saldo)", (await vis(page.getByText("Pagado", { exact: true }))) && (await vis(page.getByText(/Parcial · \$4,000\.00/))));
  ok("inicio: contrato por vencer con días", await vis(page.getByText("30 d", { exact: true })));
  ok("inicio: resumen de cobro del mes ($10,000 de $14,000)", (await vis(page.getByText("$10,000.00").first())) && (await vis(page.getByText(/de \$14,000\.00 esperados/))));
  ok("inicio: última liquidación PAGADA (no el borrador)", await vis(page.getByText(/\$12,300\.00/)), "esperaba 14,000 − 700 − 1,000");
  ok("inicio: aviso de incidencias abiertas", await vis(page.getByText(/Tienes 1 incidencia\(s\) abierta\(s\)/)));
  ok("inicio: no expone teléfono, correo ni aval del inquilino", !(await page.content()).match(/8112345678|ana@secreto|AVAL-CONFIDENCIAL/));
  await page.screenshot({ path: path.join(OUT, "portal-inicio-movil.png"), fullPage: true });

  // ---------- Pagos ----------
  await page.getByRole("navigation", { name: "Principal" }).last().getByRole("link", { name: "Pagos" }).click(); await page.waitForURL(/\/portal\/pagos/);
  ok("pagos: cobranza del mes con estados", (await vis(page.getByText("Renta del mes"))) && (await vis(page.getByText("Resta $4,000.00"))));
  ok("pagos: lista pagos recibidos con total", (await vis(page.getByText("Total $10,000.00"))) && (await page.locator("h2", { hasText: "Pagos recibidos" }).count()) === 1);
  ok("pagos: solo los suyos (sin $99,999 del otro)", !(await page.getByText("99,999").count()));
  ok("pagos: marca «Por liquidar»", await vis(page.getByText("Por liquidar").first()));
  ok("pagos: no ofrece enlaces a comprobantes de pago", !(await page.getByRole("link", { name: /comprobante/i }).count()));
  await page.getByRole("link", { name: "Mes anterior" }).click(); await page.waitForURL(/mes=/);
  ok("pagos: mes anterior muestra su pago de $8,000", await vis(page.getByText("$8,000.00").first()));
  await page.screenshot({ path: path.join(OUT, "portal-pagos-movil.png"), fullPage: true });

  // ---------- Gastos ----------
  await page.goto(B + "/portal/gastos");
  ok("gastos: lista los de sus unidades con proveedor y categoría", (await vis(page.getByText("Reparación de boiler"))) && (await vis(page.getByText(/Proveedor Demo/).first())));
  ok("gastos: total $2,250.50 y a su cargo $1,850.50", (await vis(page.getByText("$2,250.50"))) && (await vis(page.getByText("$1,850.50").first())));
  ok("gastos: distingue «Lo absorbe Anzu» y «Se descontará»", (await vis(page.getByText("Lo absorbe Anzu"))) && (await vis(page.getByText("Se descontará"))));
  ok("gastos: enlace al comprobante solo donde hay", (await page.getByRole("link", { name: "Ver comprobante" }).count()) === 1 && (await page.getByText("Sin comprobante").count()) === 1);
  ok("gastos: no aparece el gasto de otro propietario", !(await page.getByText("Gasto ajeno").count()) && !(await page.getByText("7,777").count()));

  // ---------- Incidencias ----------
  await page.goto(B + "/portal/incidencias");
  ok("incidencias: abiertas por defecto, con prioridad y foto", (await vis(page.getByText("Fuga en cocina"))) && (await vis(page.getByText("Urgente"))) && (await page.locator("img[alt^='Foto']").count()) === 1);
  ok("incidencias: no muestra resueltas ni ajenas", !(await page.getByText("Foco fundido").count()) && !(await page.getByText("Incidencia ajena").count()));
  await page.getByRole("tab", { name: "Todas" }).click(); await page.waitForURL(/vista=todas/);
  ok("incidencias: «Todas» incluye la resuelta, sigue sin la ajena", (await vis(page.getByText("Foco fundido"))) && !(await page.getByText("Incidencia ajena").count()));

  // ---------- Liquidaciones y PDF ----------
  await page.goto(B + "/portal/liquidaciones");
  ok("liquidaciones: solo las pagadas, con desglose", (await page.getByRole("link", { name: "Descargar PDF" }).count()) === 1 && (await vis(page.getByText("Neto pagado"))) && (await vis(page.getByText("$12,300.00").first())));
  ok("liquidaciones: sin el borrador ni las de otro propietario", !(await page.getByText("55,555").count()) && !(await page.getByText("Borrador").count()));
  const r = await page.request.get(`${B}/api/liquidaciones/${lPag.id}/pdf`);
  const archivo = path.join(OUT, "portal-liquidacion.pdf"); fs.writeFileSync(archivo, await r.body());
  const t = execFileSync("pdftotext", ["-layout", archivo, "-"]).toString();
  ok("PDF propio: 200 y contenido correcto", r.status() === 200 && /Estado de cuenta/.test(t) && /María Garza/.test(t) && /\$12,300\.00/.test(t), `${r.status()}`);
  const idBorrador = (await estado()).db.liquidaciones.find((l) => l.propietario_id === MARIA && l.estado === "borrador").id;
  ok("PDF del BORRADOR propio → 404 (el propietario solo ve pagadas)", (await page.request.get(`${B}/api/liquidaciones/${idBorrador}/pdf`)).status() === 404);
  ok("PDF de OTRO propietario → 404", (await page.request.get(`${B}/api/liquidaciones/${lAjena.id}/pdf`)).status() === 404);

  // ---------- Solo lectura y aislamiento ----------
  for (const r of ["/admin", "/admin/liquidaciones", "/admin/cobranza", "/admin/propietarios"]) { await page.goto(B + r); ok(`no entra a ${r}`, new URL(page.url()).pathname === "/portal"); }
  await page.goto(B + "/portal"); await page.screenshot({ path: path.join(OUT, "portal-inicio-final.png") });
  ok("el portal no tiene formularios ni botones de edición", (await page.locator("form input:not([type=hidden])").count()) === 0 && !(await page.getByRole("button", { name: /Guardar|Eliminar|Registrar|Quitar/ }).count()));

  // ---------- Escritorio ----------
  const d = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-MX" });
  const p2 = await d.newPage(); await login(p2, "maria.garza@demo.anzu.test", "demo-anzu-2026");
  ok("escritorio: menú lateral del portal", await vis(p2.getByRole("link", { name: "Liquidaciones" })));
  await p2.screenshot({ path: path.join(OUT, "portal-inicio-escritorio.png"), fullPage: true });

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
