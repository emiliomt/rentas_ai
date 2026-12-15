// Prueba de humo de la Fase 6: las liquidaciones usan el modelo comercial del propietario (porcentaje, con tope, fija)
// y guardan una foto del modelo; el detalle de la liquidación y la lista de propietarios lo muestran.
const { chromium, devices } = require("playwright");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());
const post = (t, body) => fetch(`${M}/rest/v1/${t}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(body) }).then((r) => r.json()).then((r) => r[0]);
const SVC = { "content-type": "application/json", authorization: "Bearer svc", apikey: "svc" };
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const suma = (iso, d) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);
const m0 = hoy.slice(0, 8) + "01";

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}

(async () => {
  const mk = async (nombre, modelo) => {
    const prop = await post("propietarios", { nombre, email: nombre.toLowerCase().replace(/\W+/g, "") + "@demo.anzu.test", comision_pct: 5, ...modelo });
    const casa = await post("propiedades", { nombre: "Casa " + nombre, direccion: "Calle 9", ciudad: "Saltillo", propietario_id: prop.id });
    const u = await post("unidades", { propiedad_id: casa.id, identificador: "U1", estado: "vacia" });
    const i = await post("inquilinos", { nombre: "Inq " + nombre });
    const c = await post("contratos", { unidad_id: u.id, inquilino_id: i.id, renta_mensual: 10000, deposito: 10000, dia_pago: 5, fecha_inicio: suma(hoy, -90), fecha_fin: suma(hoy, 270), estado: "activo" });
    const k = await post("cargos", { contrato_id: c.id, periodo: m0, monto: 10000, vence: suma(hoy, 3) });
    await post("pagos", { cargo_id: k.id, monto: 10000, fecha: hoy, metodo: "spei" });
    return prop;
  };
  const P = await mk("Porcentual", {});
  const T = await mk("Con Tope", { tipo_comision: "porcentaje_con_tope", comision_valor: 5, comision_tope: 300 });
  const F = await mk("Fija", { tipo_comision: "fija", comision_valor: 450 });
  const gen = (o) => fetch(`${M}/rest/v1/rpc/generate_settlement`, { method: "POST", headers: SVC, body: JSON.stringify({ p_propietario_id: o.id, p_periodo: m0 }) }).then((r) => r.json());
  const rP = await gen(P), rT = await gen(T), rF = await gen(F);
  ok("porcentaje: 5 % de 10,000 = 500", rP.comision === 500 && rP.comision_tipo === "porcentaje", JSON.stringify(rP));
  ok("con tope: 5 % = 500 pero el tope manda → 300", rT.comision === 300 && rT.comision_tipo === "porcentaje_con_tope", JSON.stringify(rT));
  ok("fija: 450 sin importar el porcentaje", rF.comision === 450 && rF.comision_tipo === "fija" && rF.comision_pct === 0, JSON.stringify(rF));
  const st = await estado();
  const lT = st.db.liquidaciones.find((l) => l.id === rT.id);
  ok("la liquidación guarda la foto del modelo (tipo/valor/tope)", lT.comision_tipo === "porcentaje_con_tope" && lT.comision_valor === 5 && lT.comision_tope === 300 && lT.neto === 9700, JSON.stringify(lT));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], locale: "es-MX" });
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  await page.goto(`${B}/admin/liquidaciones/${rT.id}`);
  ok("detalle: «Comisión (5 % (tope $300.00))» − $300.00", await vis(page.getByText(/Comisión \(5 % \(tope \$300\.00\)\)/)) && await vis(page.getByText(/− \$300\.00/)));
  ok("no se marca desactualizada (el borrador coincide con el modelo actual)", (await page.getByText(/Hay movimientos nuevos o cambios/).count()) === 0);
  await page.goto(`${B}/admin/liquidaciones/${rF.id}`);
  ok("detalle de la fija: «Comisión ($450.00 fija)»", await vis(page.getByText(/Comisión \(\$450\.00 fija\)/)));
  await page.goto(B + "/admin/propietarios");
  ok("lista de propietarios muestra el modelo", (await vis(page.getByText(/5 % \(tope \$300\.00\)/))) && (await vis(page.getByText(/\$450\.00 fija/))));

  // cambiar el modelo del propietario a fija deja desactualizado el borrador (su foto es la anterior)
  await page.goto(`${B}/admin/propietarios/${P.id}`);
  await page.selectOption("#campo-tipo_comision", "fija"); await page.fill("#campo-comision_valor", "700");
  await page.getByRole("button", { name: "Guardar" }).first().click();
  ok("modelo actualizado a fija 700", await (async () => { const f = Date.now() + 8000; while (Date.now() < f) { const o = (await estado()).db.propietarios.find((x) => x.id === P.id); if (o.tipo_comision === "fija" && o.comision_valor === 700 && o.comision_pct === 0) return true; await new Promise((r) => setTimeout(r, 200)); } return false; })());
  await page.goto(`${B}/admin/liquidaciones/${rP.id}`);
  ok("el borrador ya calculado avisa que cambió (modelo nuevo)", await vis(page.getByText(/Hay movimientos nuevos o cambios/)));
  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK");
  process.exit(fails ? 1 : 0);
})();
