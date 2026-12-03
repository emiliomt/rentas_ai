#!/usr/bin/env node
// Genera archivos de MUESTRA (ficticios) para probar las subidas de la app:
//   muestras/comprobante-pago-spei.png      → comprobante de pago (Cobranza → registrar pago)
//   muestras/comprobante-gasto-ticket.jpg   → comprobante de gasto (Gastos), prueba JPEG
//   muestras/contrato-arrendamiento.pdf     → contrato (Contratos) o aval (Inquilinos), prueba PDF
// Todo lleva la leyenda «DOCUMENTO FICTICIO»: sin datos reales, bancos reales ni CLABE reales.
//   node scripts/generar-muestras.cjs      (requiere Playwright/Chromium)
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const SALIDA = path.join(__dirname, "..", "muestras");
fs.mkdirSync(SALIDA, { recursive: true });

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const [anio, mes, dia] = hoy.split("-");
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaLarga = `${Number(dia)} de ${MESES[Number(mes) - 1]} de ${anio}`;
const periodo = `${MESES[Number(mes) - 1]} de ${anio}`;

const base = `
  *{box-sizing:border-box;margin:0} body{font-family:Helvetica,Arial,sans-serif;color:#1c1917;background:#fff}
  .marca{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
  .marca span{transform:rotate(-28deg);font-size:64px;font-weight:700;color:rgba(190,24,24,.13);letter-spacing:4px;white-space:nowrap}`;

const comprobante = `<!doctype html><meta charset="utf-8"><style>${base}
  .c{width:420px;padding:28px 26px;background:#fff;position:relative;overflow:hidden}
  .top{background:#195640;color:#fff;margin:-28px -26px 18px;padding:22px 26px}
  .top h1{font-size:19px} .top p{font-size:12px;opacity:.85;margin-top:3px}
  .ok{display:inline-block;background:#dcfce7;color:#166534;font-weight:700;font-size:12px;padding:4px 10px;border-radius:99px;margin-bottom:14px}
  .monto{font-size:34px;font-weight:700;margin:2px 0 16px}
  dl{display:grid;grid-template-columns:128px 1fr;row-gap:9px;font-size:13px} dt{color:#78716c} dd{font-weight:600;word-break:break-all}
  hr{border:0;border-top:1px dashed #d6d3d1;margin:16px 0}
  .pie{font-size:11px;color:#78716c;margin-top:16px;line-height:1.45}
</style>
<div class="c"><div class="top"><h1>Banco Demo</h1><p>Comprobante de transferencia SPEI</p></div>
  <span class="ok">✔ Operación aplicada</span>
  <div class="monto">$8,500.00 MXN</div>
  <dl>
    <dt>Fecha</dt><dd>${fechaLarga}, 10:42 h</dd>
    <dt>Concepto</dt><dd>Renta ${periodo} – Depto 101</dd>
    <dt>Cuenta ordenante</dt><dd>Inquilino Ficticio · ****0013</dd>
    <dt>Beneficiario</dt><dd>Anzu Rentas (FICTICIO)</dd>
    <dt>CLABE destino</dt><dd>000000000000000026</dd>
    <dt>Banco destino</dt><dd>Banco Demo</dd>
    <dt>Clave de rastreo</dt><dd>DEMO${anio}${mes}${dia}0042A7F9K2</dd>
    <dt>Referencia</dt><dd>1234567</dd>
  </dl>
  <hr><p class="pie">Documento FICTICIO generado para probar la carga de comprobantes en Anzu Rentas. No es un comprobante real ni tiene validez bancaria.</p>
  <div class="marca"><span>FICTICIO</span></div></div>`;

const ticket = `<!doctype html><meta charset="utf-8"><style>${base}
  body{background:#f5f5f4} .t{width:380px;margin:0;padding:26px 24px;background:#fffef9;position:relative;overflow:hidden;font-family:"Courier New",monospace;font-size:13px}
  h1{font-family:Helvetica,Arial,sans-serif;font-size:19px;text-align:center} .s{text-align:center;color:#57534e;font-size:12px;margin:2px 0 12px}
  table{width:100%;border-collapse:collapse} td{padding:3px 0;vertical-align:top} td:last-child{text-align:right;white-space:nowrap}
  hr{border:0;border-top:1px dashed #a8a29e;margin:10px 0} .tot td{font-weight:700;font-size:15px}
  .pie{text-align:center;font-size:11px;color:#78716c;margin-top:12px;line-height:1.45}
</style>
<div class="t"><h1>Plomería Demo S.A. (FICTICIA)</h1><p class="s">Calle Ejemplo 123, Col. Demo · Monterrey, N.L.<br>RFC XAXX010101000 · Tel. 81 0000 0000</p>
  <p>Fecha: ${fechaLarga}<br>Folio: A-00421<br>Cliente: Anzu Rentas (FICTICIO)<br>Obra: Depto 101 · Torre MTY</p><hr>
  <p style="color:#78716c;font-size:11px;margin-bottom:4px">Precios con IVA incluido</p><table>
    <tr><td>1 Reparación de boiler</td><td>$1,200.00</td></tr>
    <tr><td>2 Válvula de paso</td><td>$ 360.00</td></tr>
    <tr><td>1 Mano de obra</td><td>$ 290.50</td></tr>
  </table><hr>
  <table><tr><td>Subtotal</td><td>$1,595.26</td></tr><tr><td>IVA 16 %</td><td>$ 255.24</td></tr><tr class="tot"><td>TOTAL</td><td>$1,850.50</td></tr></table><hr>
  <p>Forma de pago: Efectivo<br>Pagado: ${fechaLarga}</p>
  <p class="pie">TICKET FICTICIO para pruebas de Anzu Rentas.<br>Sin validez fiscal.</p>
  <div class="marca"><span style="font-size:54px">FICTICIO</span></div></div>`;

const contrato = `<!doctype html><meta charset="utf-8"><style>${base}
  @page{size:Letter;margin:22mm 20mm}
  body{font-family:"Times New Roman",serif;font-size:12.5pt;line-height:1.5} h1{text-align:center;font-size:17pt;margin-bottom:4px}
  .sub{text-align:center;color:#b91c1c;font-weight:700;font-size:11pt;margin-bottom:16px} h2{font-size:12.5pt;margin:14px 0 4px}
  p{text-align:justify;margin-bottom:6px} .firmas{display:flex;justify-content:space-around;margin-top:56px;text-align:center}
  .firmas div{width:42%;border-top:1px solid #1c1917;padding-top:6px;font-size:11pt}
  .marca{position:fixed}.marca span{font-size:96px}
</style>
<h1>CONTRATO DE ARRENDAMIENTO DE VIVIENDA</h1><p class="sub">DOCUMENTO FICTICIO – SOLO PARA PRUEBAS DE ANZU RENTAS</p>
<p>Contrato que celebran, por una parte, <b>María Elena Garza Treviño (FICTICIA)</b>, en lo sucesivo «EL ARRENDADOR», representada por <b>Anzu Rentas</b> como administrador, y por la otra <b>Inquilino Ficticio</b>, en lo sucesivo «EL ARRENDATARIO», al tenor de las siguientes cláusulas:</p>
<h2>PRIMERA. Objeto.</h2><p>El arrendador concede el uso del inmueble ubicado en <b>Depto 101, Torre MTY, Av. Ficticia 2000, Monterrey, Nuevo León</b>, destinado exclusivamente a casa habitación.</p>
<h2>SEGUNDA. Vigencia.</h2><p>El contrato tendrá una duración de doce meses, del <b>${Number(dia)} de ${MESES[Number(mes) - 1]} de ${anio}</b> al <b>${Number(dia)} de ${MESES[Number(mes) - 1]} de ${Number(anio) + 1}</b>.</p>
<h2>TERCERA. Renta.</h2><p>La renta mensual es de <b>$8,500.00 (ocho mil quinientos pesos 00/100 M.N.)</b>, pagadera por adelantado a más tardar el día <b>cinco</b> de cada mes mediante transferencia a la cuenta que Anzu Rentas indique.</p>
<h2>CUARTA. Depósito.</h2><p>El arrendatario entrega un depósito en garantía de <b>$8,500.00</b>, que se devolverá al término del contrato, descontando en su caso los daños y adeudos comprobables.</p>
<h2>QUINTA. Obligado solidario.</h2><p><b>Aval Ficticio</b> se constituye como obligado solidario del arrendatario respecto de todas las obligaciones de este contrato.</p>
<h2>SEXTA. Mantenimiento.</h2><p>El arrendatario conservará el inmueble en buen estado; las reparaciones mayores corren por cuenta del arrendador.</p>
<h2>SÉPTIMA. Jurisdicción.</h2><p>Para su interpretación, las partes se someten a los tribunales competentes de Monterrey, Nuevo León.</p>
<p style="margin-top:12px">Leído el presente, las partes lo firman en Monterrey, Nuevo León, el ${fechaLarga}.</p>
<div class="firmas"><div>EL ARRENDADOR<br>(FICTICIO)</div><div>EL ARRENDATARIO<br>(FICTICIO)</div></div>
<div class="marca"><span>FICTICIO</span></div>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 420, height: 800 } });
  const pagina = await ctx.newPage();

  await pagina.setContent(comprobante);
  await pagina.locator(".c").screenshot({ path: path.join(SALIDA, "comprobante-pago-spei.png") });

  await pagina.setViewportSize({ width: 380, height: 800 });
  await pagina.setContent(ticket);
  await pagina.locator(".t").screenshot({ path: path.join(SALIDA, "comprobante-gasto-ticket.jpg"), type: "jpeg", quality: 88 });

  await pagina.setContent(contrato);
  await pagina.pdf({ path: path.join(SALIDA, "contrato-arrendamiento.pdf"), format: "Letter", printBackground: true });

  await browser.close();
  for (const f of fs.readdirSync(SALIDA).filter((x) => !x.endsWith(".md"))) console.log(`✔ muestras/${f} (${(fs.statSync(path.join(SALIDA, f)).size / 1024).toFixed(0)} KB)`);
})().catch((e) => { console.error(e); process.exit(1); });
