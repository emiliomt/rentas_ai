import { describe, expect, it } from "vitest";
import { aCentavos, formatMXN } from "./money";
import { diasEntre, formatFecha, formatPeriodo, hoyMx, primerDiaMes } from "./dates";

describe("money", () => {
  it("formatea MXN en es-MX", () => {
    expect(formatMXN(1234.5)).toBe("$1,234.50");
    expect(formatMXN("30500")).toBe("$30,500.00");
  });
  it("convierte a centavos sin error de flotante", () => {
    expect(aCentavos(1642.5)).toBe(164250);
    expect(aCentavos("320.50")).toBe(32050);
    expect(aCentavos(1.005 * 3)).toBe(301); // ruido de flotante → redondea al centavo
  });
});

describe("dates", () => {
  it("hoyMx usa la zona de Monterrey, no la del servidor", () => {
    // 2026-03-02 03:30 UTC = 2026-03-01 21:30 en Monterrey (UTC−6)
    expect(hoyMx(new Date("2026-03-02T03:30:00Z"))).toBe("2026-03-01");
    expect(hoyMx(new Date("2026-03-02T06:30:00Z"))).toBe("2026-03-02");
  });
  it("formatea fechas sin corrimiento de zona", () => {
    expect(formatFecha("2026-03-05")).toContain("5");
    expect(formatFecha("2026-03-05")).toContain("mar");
    expect(formatPeriodo("2026-03-01")).toBe("marzo de 2026");
  });
  it("utilidades", () => {
    expect(primerDiaMes("2026-03-17")).toBe("2026-03-01");
    expect(diasEntre("2026-03-05", "2026-03-20")).toBe(15);
    expect(diasEntre("2026-02-28", "2026-03-01")).toBe(1);
  });
});
