# Archivos de muestra (FICTICIOS)

Para probar las subidas de la app sin usar documentos reales. Todos llevan la marca de agua «FICTICIO».

| Archivo | Dónde probarlo | Tipo |
|---|---|---|
| `comprobante-pago-spei.png` | *Cobranza → un cargo → Registrar pago → Comprobante* | PNG |
| `comprobante-gasto-ticket.jpg` | *Gastos → + Gasto → Comprobante* (monto del ticket: $1,850.50) | JPEG |
| `contrato-arrendamiento.pdf` | *Contratos → Contrato firmado*, o *Inquilinos → Archivo del aval* | PDF (2 páginas) |

Regenerarlos: `node scripts/generar-muestras.cjs` (requiere Playwright/Chromium).
