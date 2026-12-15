import { describe, expect, it } from "vitest";
import { comisionCentavos, etiquetaComision, modeloDeFila } from "./comision";

describe("comisionCentavos (espejo de calcular_comision)", () => {
  it("porcentaje", () => {
    expect(comisionCentavos({ tipo: "porcentaje", valor: 5 }, 1_000_000)).toBe(50_000);
    expect(comisionCentavos({ tipo: "porcentaje", valor: 4.5 }, 1_234_567)).toBe(55_556);
    expect(comisionCentavos({ tipo: "porcentaje", valor: 5 }, 0)).toBe(0);
  });
  it("porcentaje con tope", () => {
    expect(comisionCentavos({ tipo: "porcentaje_con_tope", valor: 5, tope: 300 }, 1_000_000)).toBe(30_000);
    expect(comisionCentavos({ tipo: "porcentaje_con_tope", valor: 5, tope: 800 }, 1_000_000)).toBe(50_000);
  });
  it("fija: solo si hubo cobros", () => {
    expect(comisionCentavos({ tipo: "fija", valor: 450 }, 1_000_000)).toBe(45_000);
    expect(comisionCentavos({ tipo: "fija", valor: 450 }, 0)).toBe(0);
  });
});

describe("etiquetas y filas", () => {
  it("etiquetaComision", () => {
    expect(etiquetaComision({ tipo: "porcentaje", valor: 5 })).toBe("5 %");
    expect(etiquetaComision({ tipo: "porcentaje", valor: "4.50" })).toBe("4.5 %");
    expect(etiquetaComision({ tipo: "porcentaje_con_tope", valor: 5, tope: 800 })).toMatch(/^5 % \(tope \$800\.00\)$/);
    expect(etiquetaComision({ tipo: "fija", valor: 450 })).toMatch(/^\$450\.00 fija$/);
    expect(etiquetaComision({ valor: 5 })).toBe("5 %");
  });
  it("modeloDeFila cae a porcentaje con comision_pct si falta el modelo", () => {
    expect(modeloDeFila({ comision_pct: 5 })).toEqual({ tipo: "porcentaje", valor: 5, tope: null });
    expect(modeloDeFila({ tipo_comision: "fija", comision_valor: "450", comision_tope: null })).toEqual({ tipo: "fija", valor: 450, tope: null });
  });
});
