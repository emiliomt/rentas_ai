import { renderToBuffer } from "@react-pdf/renderer";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { EstadoCuenta } from "@/lib/liquidaciones";
import { EstadoCuentaPdf } from "./estado-cuenta";

const base = (): EstadoCuenta => ({
  liquidacion: { id: "l1", propietario_id: "p1", periodo: "2026-11-01", rentas_cobradas: 30500, comision_pct: 5, comision: 1525, gastos: 6050, saldo_anterior: 0, neto: 22925, estado: "pagada", fecha_pago: "2026-12-01" },
  propietario: { id: "p1", nombre: "María Elena Garza Treviño", rfc: null, clabe: "032180000118359719", comision_pct: 5 },
  pagos: [{ pago_id: "x1", fecha: "2026-11-05", monto: 8500, metodo: "transferencia", propiedad: "Colotlán", unidad: "Casa 1", periodo_cargo: "2026-11-01" }],
  gastos: [{ gasto_id: "g1", fecha: "2026-11-12", concepto: "Reparación de boiler", categoria: "mantenimiento", monto: 1850, proveedor: null, propiedad: "Colotlán", unidad: "Casa 1" }],
  actual: null, desactualizada: false,
});

const hayPdftotext = spawnSync("pdftotext", ["-v"]).error === undefined;
const texto = (buf: Buffer) => {
  const f = path.join(mkdtempSync(path.join(tmpdir(), "pdf-")), "t.pdf");
  writeFileSync(f, buf);
  return execFileSync("pdftotext", ["-layout", f, "-"]).toString();
};

describe("EstadoCuentaPdf", () => {
  it("genera un PDF válido", async () => {
    const buf = await renderToBuffer(<EstadoCuentaPdf ec={base()} generado="2026-12-01" />);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  });

  it.skipIf(!hayPdftotext)("un estado de cuenta largo pagina, repite el encabezado y numera las páginas", async () => {
    const ec = base();
    ec.pagos = Array.from({ length: 90 }, (_, i) => ({ pago_id: `p${i}`, fecha: "2026-11-05", monto: 1000 + i, metodo: "efectivo", propiedad: "Torre MTY", unidad: `Depto ${100 + i}`, periodo_cargo: "2026-11-01" }));
    ec.gastos = Array.from({ length: 25 }, (_, i) => ({ gasto_id: `g${i}`, fecha: "2026-11-12", concepto: `Gasto número ${i + 1}`, categoria: "otro", monto: 50, proveedor: "Proveedor", propiedad: "Torre MTY", unidad: "Depto 100" }));
    const t = texto(await renderToBuffer(<EstadoCuentaPdf ec={ec} generado="2026-12-01" />));
    const paginas = t.split("\f").filter((p) => p.trim()).length;
    expect(paginas).toBeGreaterThanOrEqual(3);
    expect(t).toContain(`Página ${paginas} de ${paginas}`);
    expect(t).toContain("Página 1 de");
    expect((t.match(/Unidad y concepto/g) ?? []).length).toBeGreaterThanOrEqual(2); // encabezado de tabla fijo en cada página
    expect(t).toContain("Depto 189");             // la última fila no se perdió
    expect(t).toContain("Neto a pagar");          // el resumen no se parte
  });

  it.skipIf(!hayPdftotext)("borrador desactualizado y saldo negativo se rotulan", async () => {
    const ec = base();
    ec.liquidacion = { ...ec.liquidacion, estado: "borrador", fecha_pago: null, saldo_anterior: -500, neto: -2045 };
    ec.desactualizada = true;
    const t = texto(await renderToBuffer(<EstadoCuentaPdf ec={ec} generado="2026-12-01" />));
    expect(t).toContain("BORRADOR");
    expect(t).toContain("movimientos posteriores al cálculo");
    expect(t).toContain("Saldo anterior");
    expect(t).toContain("Saldo a cargo del propietario");
    expect(t).toContain("Este saldo se descuenta en la siguiente liquidación");
    expect(t).not.toContain("Pagada el");
  });
});
