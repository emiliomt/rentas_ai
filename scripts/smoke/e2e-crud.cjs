// Prueba de humo del CRUD de admin contra el Supabase simulado (scripts/smoke/mock-supabase.mjs).
const { chromium, devices } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const B = "http://127.0.0.1:3111", M = "http://127.0.0.1:54321";
const OUT = process.argv[2] || "/tmp";
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "✔" : "✘", n, c ? "" : extra); if (!c) fails++; };
const vis = async (loc, t = 6000) => { try { await loc.first().waitFor({ state: "visible", timeout: t }); return true; } catch { return false; } };
const estado = () => fetch(M + "/__estado").then((r) => r.json());

const PDF = path.join(OUT, "contrato-demo.pdf");
fs.writeFileSync(PDF, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const FALSO = path.join(OUT, "malicioso.pdf");
fs.writeFileSync(FALSO, "<html><script>alert(1)</script></html>");

async function login(page, email, pass) {
  await page.goto(B + "/login");
  await page.fill("input[name=email]", email); await page.fill("input[name=password]", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}
const enviar = (page, texto) => page.getByRole("button", { name: texto }).click();
// El navegador bloquea required/min/max antes de enviar; para probar zod en el servidor apagamos la validación nativa.
const sinNativa = (page) => page.evaluate(() => document.querySelectorAll("form").forEach((f) => (f.noValidate = true)));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "es-MX", deviceScaleFactor: 2 });
  ctx.on("dialog", (d) => d.accept()); // confirm() de eliminar/revocar
  const page = await ctx.newPage();
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");

  // ---------- Propietarios ----------
  await page.goto(B + "/admin/propietarios");
  ok("lista vacía con llamada a la acción", await vis(page.getByText("Aún no hay propietarios.")));
  await page.getByRole("link", { name: "Agregar propietario" }).click();
  ok("comisión por defecto viene de configuración (5)", (await page.inputValue("#campo-comision_valor")) === "5");
  await page.fill("#campo-comision_valor", ""); await sinNativa(page); await enviar(page, "Crear propietario");
  ok("validación zod: errores por campo en español", (await vis(page.getByText("Ingresa el nombre"))) && (await vis(page.getByText("Ingresa el correo"))));
  await page.fill("#campo-nombre", "Elena Prueba"); await page.fill("#campo-email", "ELENA@Demo.Anzu.Test");
  await page.fill("#campo-clabe", "032180000118359718"); await page.fill("#campo-comision_valor", "5");
  await enviar(page, "Crear propietario");
  ok("CLABE con dígito verificador malo se rechaza", await vis(page.getByText("Dígito verificador de la CLABE inválido")));
  ok("al fallar, conserva lo capturado", (await page.inputValue("#campo-nombre")) === "Elena Prueba");
  await page.fill("#campo-clabe", "0321 8000 0118 3597 19");
  await page.selectOption("#campo-tipo_comision", "porcentaje_con_tope"); await enviar(page, "Crear propietario");
  ok("modelo «con tope» exige el tope", await vis(page.getByText("Indica el tope en MXN")));
  await page.fill("#campo-comision_tope", "800"); await page.fill("#campo-comision_colocacion", "4500");
  await enviar(page, "Crear propietario");
  await page.waitForURL(/\/admin\/propietarios\/[0-9a-f-]{36}$/);
  ok("crea y redirige al detalle (correo normalizado)", (await page.inputValue("#campo-email")) === "elena@demo.anzu.test");
  const eP = (await estado()).db.propietarios.find((x) => x.nombre === "Elena Prueba");
  ok("modelo comercial guardado (con tope 800, colocación 4,500) y espejo comision_pct", eP.tipo_comision === "porcentaje_con_tope" && eP.comision_valor === 5 && eP.comision_tope === 800 && eP.comision_colocacion === 4500 && eP.comision_pct === 5, JSON.stringify(eP));
  ok("el detalle muestra el modelo guardado", (await page.inputValue("#campo-tipo_comision")) === "porcentaje_con_tope" && (await page.inputValue("#campo-comision_tope")) === "800");
  const propId = page.url().split("/").pop();
  await page.screenshot({ path: path.join(OUT, "crud-propietario-movil.png"), fullPage: true });

  // Acceso al portal
  await page.getByRole("button", { name: "Crear acceso" }).click();
  const claveLoc = page.locator("code");
  ok("muestra contraseña temporal una sola vez", await vis(claveLoc));
  const clave = (await claveLoc.innerText()).trim();
  ok("la contraseña temporal tiene 14 caracteres sin ambiguos", /^[A-HJ-NP-Za-km-z2-9]{14}$/.test(clave), clave);
  await page.reload();
  ok("tras recargar ya no se muestra", !(await page.locator("code").count()));
  ok("el acceso queda activo", await vis(page.getByText("Activo. Inicia sesión con")));
  ok("el perfil se creó como propietario", (await estado()).db.profiles.some((p) => p.propietario_id === propId && p.rol === "propietario"));

  // Edición + sincronía de correo de acceso
  await page.fill("#campo-nombre", "Elena Prueba Soto"); await page.fill("#campo-email", "elena.nueva@demo.anzu.test");
  await enviar(page, "Guardar");
  ok("guarda cambios", await vis(page.getByText("Cambios guardados.")));
  ok("el correo de acceso sigue al del propietario", (await estado()).users.includes("elena.nueva@demo.anzu.test"));

  // ---------- Propiedades / unidades / inquilinos ----------
  await page.goto(B + "/admin/propiedades/nuevo?propietario=" + propId);
  ok("preselecciona propietario por query", (await page.inputValue("#campo-propietario_id")) === propId);
  await page.fill("#campo-nombre", "Colotlán"); await page.fill("#campo-direccion", "Calle Demo 1"); await page.fill("#campo-ciudad", "Colotlán");
  await enviar(page, "Crear propiedad"); await page.waitForURL(/\/admin\/propiedades$/);
  ok("propiedad en lista con su propietario", await vis(page.getByText("Elena Prueba Soto")));
  await page.getByRole("link", { name: /Colotlán/ }).click();
  await page.getByRole("link", { name: "Agregar unidad" }).click();
  await page.fill("#campo-identificador", "Casa 1"); await enviar(page, "Crear unidad"); await page.waitForURL(/\/admin\/unidades$/);
  ok("unidad creada como Vacía", await vis(page.getByText("Vacía")));
  await page.goto(B + "/admin/unidades/nuevo");
  await page.selectOption("#campo-propiedad_id", { label: "Colotlán" }); await page.fill("#campo-identificador", "Casa 1"); await page.selectOption("#campo-estado", "vacia");
  await enviar(page, "Crear unidad");
  ok("identificador duplicado en la misma propiedad", await vis(page.getByText("Ya existe una unidad con ese identificador en esa propiedad.")));

  await page.goto(B + "/admin/inquilinos/nuevo");
  await page.fill("#campo-nombre", "Ana Inquilina"); await page.fill("#campo-telefono", "abc"); await enviar(page, "Crear inquilino");
  ok("teléfono inválido", await vis(page.getByText(/Teléfono inválido/)));
  await page.fill("#campo-telefono", "81 1234 5678"); await enviar(page, "Crear inquilino");
  await page.waitForURL(/\/admin\/inquilinos\/[0-9a-f-]{36}$/);
  const inqId = page.url().split("/").pop();
  await page.setInputFiles("#campo-aval_archivo", FALSO); await enviar(page, "Guardar");
  ok("aval con contenido no-PDF se rechaza (firma real)", await vis(page.getByText(/Tipo de archivo no permitido/)));
  await page.setInputFiles("#campo-aval_archivo", PDF); await enviar(page, "Guardar");
  ok("aval PDF se sube", await vis(page.getByText("Cambios guardados.")));
  ok("va a la carpeta del inquilino en el bucket correcto", (await estado()).storage.some((p) => p.startsWith(`inquilinos/${inqId}/`) && p.endsWith(".pdf")));

  // ---------- Contratos ----------
  await page.goto(B + "/admin/contratos/nuevo");
  await page.selectOption("#campo-unidad_id", { index: 1 }); await page.selectOption("#campo-inquilino_id", { index: 1 });
  await page.fill("#campo-renta_mensual", "0"); await page.selectOption("#campo-estado", "activo"); await page.fill("#campo-dia_pago", "31");
  await page.check("#campo-tiene_garantia"); await sinNativa(page);
  await enviar(page, "Crear contrato");
  ok("renta 0, día 31 y garantía incompleta se rechazan",
    (await vis(page.getByText("La renta debe ser mayor a 0"))) && (await vis(page.getByText("El día de pago debe estar entre 1 y 28"))) && (await vis(page.getByText("Indica el % de garantía"))));
  const hoy = new Date(); const fin = new Date(hoy.getTime() + 40 * 86400000).toISOString().slice(0, 10);
  await page.fill("#campo-renta_mensual", "12,500.50"); await page.fill("#campo-dia_pago", "5");
  await page.fill("#campo-fecha_inicio", "2026-01-01"); await page.fill("#campo-fecha_fin", "2026-01-01");
  await page.fill("#campo-garantia_pct", "100"); await page.fill("#campo-garantia_tope_meses", "3");
  await page.fill("#campo-proveedor_garantia", "Garantía Demo SA"); await page.fill("#campo-poliza_numero", "POL-77"); await page.fill("#campo-poliza_vigencia", "2027-06-30");
  await enviar(page, "Crear contrato");
  ok("fin debe ser posterior al inicio", await vis(page.getByText("La fecha de fin debe ser posterior al inicio")));
  await page.fill("#campo-fecha_fin", fin);
  await page.setInputFiles("#campo-archivo_pdf", FALSO); await enviar(page, "Crear contrato");
  ok("PDF falso rechazado y el contrato NO se crea", (await vis(page.getByText(/Tipo de archivo no permitido/))) && (await estado()).db.contratos.length === 0);
  await page.setInputFiles("#campo-archivo_pdf", PDF); await enviar(page, "Crear contrato");
  await page.waitForURL(/\/admin\/contratos$/);
  const st = await estado();
  ok("contrato creado con montos normalizados", st.db.contratos[0]?.renta_mensual === 12500.5 && st.db.contratos[0]?.dia_pago === 5);
  ok("PDF en carpeta de la unidad", st.storage.some((p) => p.startsWith(`contratos/${st.db.unidades[0].id}/`)));
  ok("garantía guardada", st.db.contratos[0]?.tiene_garantia === true && st.db.contratos[0]?.garantia_pct === 100 && st.db.contratos[0]?.garantia_tope_meses === 3);
  ok("datos de la póliza guardados y visibles en la lista", st.db.contratos[0]?.proveedor_garantia === "Garantía Demo SA" && st.db.contratos[0]?.poliza_numero === "POL-77" && st.db.contratos[0]?.poliza_vigencia === "2027-06-30" && (await vis(page.getByText(/Con garantía \(póliza hasta/))));
  ok("activar el contrato dejó la unidad Rentada", st.db.unidades[0]?.estado === "rentada");
  ok("lista marca 'Vence en N d' (≤ 60 días)", await vis(page.getByText(/Vence en \d+ d/)));
  await page.screenshot({ path: path.join(OUT, "crud-contratos-movil.png") });

  await page.goto(B + "/admin/contratos/nuevo");
  await page.selectOption("#campo-unidad_id", { index: 1 }); await page.selectOption("#campo-inquilino_id", { index: 1 });
  await page.fill("#campo-renta_mensual", "9000"); await page.selectOption("#campo-estado", "activo");
  await page.fill("#campo-dia_pago", "1"); await page.fill("#campo-fecha_inicio", "2026-02-01"); await page.fill("#campo-fecha_fin", "2027-02-01");
  await enviar(page, "Crear contrato");
  ok("segundo contrato activo en la misma unidad se rechaza", await vis(page.getByText("Esa unidad ya tiene un contrato activo")));

  // Editar: unidad inmutable
  await page.goto(B + "/admin/contratos"); await page.locator("ul a").first().click();
  ok("al editar, la unidad es de solo lectura", await page.locator("#campo-unidad_id").isDisabled());
  await page.selectOption("#campo-estado", "terminado"); await enviar(page, "Guardar");
  ok("terminar el contrato libera la unidad (Vacía)", (await vis(page.getByText("Cambios guardados."))) && (await estado()).db.unidades[0].estado === "vacia");

  // ---------- Eliminar con FK ----------
  await page.goto(B + "/admin/propietarios/" + propId);
  await page.getByRole("button", { name: "Eliminar", exact: true }).click();
  ok("no deja eliminar propietario con propiedades", await vis(page.getByText(/No se puede eliminar: tiene registros relacionados/)));
  await page.goto(B + "/admin/contratos"); await page.locator("ul a").first().click();
  await page.getByRole("button", { name: "Eliminar", exact: true }).click(); await page.waitForURL(/\/admin\/contratos$/);
  ok("elimina contrato sin cargos y borra su PDF", (await estado()).db.contratos.length === 0 && !(await estado()).storage.some((p) => p.startsWith("contratos/")));

  // ---------- IDs inválidos / autorización ----------
  await page.goto(B + "/admin/propietarios/no-es-uuid"); ok("id inválido → 404", await vis(page.getByText("Página no encontrada")));
  await page.goto(B + "/admin/contratos/00000000-0000-4000-8000-000000000000"); ok("id inexistente → 404", await vis(page.getByText("Página no encontrada")));

  // ---------- Propietario: entra con la clave temporal, y la cambia ----------
  await page.goto(B + "/admin"); await page.getByRole("button", { name: "Salir" }).click(); await page.waitForURL("**/login");
  await login(page, "elena.nueva@demo.anzu.test", clave);
  ok("el propietario nuevo entra con la contraseña temporal", new URL(page.url()).pathname === "/portal", page.url());
  await page.goto(B + "/admin/propietarios"); ok("y no entra a /admin", new URL(page.url()).pathname === "/portal");
  await page.goto(B + "/cuenta");
  await page.fill("input[name=password]", "corta"); await page.fill("input[name=confirmar]", "corta"); await sinNativa(page); await enviar(page, "Cambiar contraseña");
  ok("cuenta: contraseña corta rechazada", await vis(page.getByText("Mínimo 10 caracteres")));
  await page.fill("input[name=password]", "una-clave-nueva-123"); await page.fill("input[name=confirmar]", "no-coincide-123"); await enviar(page, "Cambiar contraseña");
  ok("cuenta: confirmación distinta rechazada", await vis(page.getByText("Las contraseñas no coinciden")));
  await page.fill("input[name=password]", "una-clave-nueva-123"); await page.fill("input[name=confirmar]", "una-clave-nueva-123"); await enviar(page, "Cambiar contraseña");
  ok("cuenta: contraseña actualizada", await vis(page.getByText("Contraseña actualizada.")));

  // Revocar acceso (como admin)
  await page.goto(B + "/portal"); await page.getByRole("button", { name: "Salir" }).click(); await page.waitForURL("**/login");
  await login(page, "admin@demo.anzu.test", "demo-anzu-2026");
  await page.goto(B + "/admin/propietarios/" + propId);
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();
  ok("restablecer genera otra contraseña temporal", await vis(page.locator("code")));
  await page.getByRole("button", { name: "Revocar acceso" }).click();
  ok("revocar acceso quita usuario y perfil", (await vis(page.getByRole("button", { name: "Crear acceso" }))) && !(await estado()).users.includes("elena.nueva@demo.anzu.test") && !(await estado()).db.profiles.some((p) => p.propietario_id === propId));
  ok("tras revocar, la pantalla vuelve a «Sin acceso»", await vis(page.getByText("Sin acceso. Se creará un usuario")));

  // Escritorio
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const p2 = await ctx2.newPage(); await login(p2, "admin@demo.anzu.test", "demo-anzu-2026");
  await p2.goto(B + "/admin/propietarios"); await p2.screenshot({ path: path.join(OUT, "crud-propietarios-escritorio.png") });

  await browser.close();
  console.log(fails ? `\n${fails} FALLAS` : "\nTODO OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
