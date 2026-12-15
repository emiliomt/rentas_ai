import { describe, expect, it } from "vitest";
import { calcularEstadoCargo, sumarDias } from "./estado-cargo";

describe("calcularEstadoCargo (espejo de la función SQL)", () => {
  const f = (m: number, p: number, hoy: string) => calcularEstadoCargo(m, p, "2026-03-05", 3, hoy);
  it("pagado gana a vencido", () => expect(f(1000, 1000, "2026-06-01")).toBe("pagado"));
  it("sobrepago cuenta como pagado", () => expect(f(1000, 1500, "2026-03-01")).toBe("pagado"));
  it("dentro de gracia sigue pendiente/parcial", () => {
    expect(f(1000, 0, "2026-03-08")).toBe("pendiente");
    expect(f(1000, 1, "2026-03-08")).toBe("parcial");
  });
  it("pasada la gracia es vencido, aun con pago parcial", () => {
    expect(f(1000, 0, "2026-03-09")).toBe("vencido");
    expect(f(1000, 400, "2026-03-09")).toBe("vencido");
  });
  it("sumarDias cruza meses y años", () => {
    expect(sumarDias("2026-12-30", 3)).toBe("2027-01-02");
    expect(sumarDias("2026-03-01", 4)).toBe("2026-03-05");
  });
});
