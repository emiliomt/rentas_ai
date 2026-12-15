import { describe, expect, it } from "vitest";
import { mensajeAprobacion, mensajeDeposito } from "./mensajes";

describe("mensajes", () => {
  it("depósito: monto, periodo y enlace", () => {
    const m = mensajeDeposito({ monto: 21662.5, periodo: "2026-11-01", enlace: "https://x.mx/api/estado-cuenta/t" });
    expect(m).toBe("Te depositamos $21,662.50 de Noviembre de 2026. Tu estado de cuenta: https://x.mx/api/estado-cuenta/t");
  });
  it("aprobación: usa el primer nombre y el enlace", () => {
    const m = mensajeAprobacion({ propietario: "María Garza", concepto: "Boiler", monto: 5000, propiedad: "Casa A", unidad: "U1", enlace: "https://x.mx/aprobar/t" });
    expect(m).toContain("Hola María,");
    expect(m).toContain("$5,000.00");
    expect(m).toContain("https://x.mx/aprobar/t");
  });
});
