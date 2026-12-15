import { describe, expect, it } from "vitest";
import { codigoDeGenerar } from "./liquidacion";

describe("codigoDeGenerar (mensajes de generate_settlement)", () => {
  it("traduce cada caso", () => {
    expect(codigoDeGenerar("La liquidación de ese periodo ya está pagada")).toEqual({ ok: false, codigo: "pagada" });
    expect(codigoDeGenerar("Cierra primero la liquidación pendiente de 2026-10")).toEqual({ ok: false, codigo: "orden", periodoPendiente: "2026-10" });
    expect(codigoDeGenerar("No hay movimientos que liquidar en este periodo")).toEqual({ ok: false, codigo: "sin-movimientos" });
    expect(codigoDeGenerar("El periodo debe ser el primer día del mes")).toEqual({ ok: false, codigo: "periodo" });
    expect(codigoDeGenerar("No se liquidan meses futuros")).toEqual({ ok: false, codigo: "periodo" });
    expect(codigoDeGenerar("El propietario no existe")).toEqual({ ok: false, codigo: "no-existe" });
    expect(codigoDeGenerar("algo raro")).toEqual({ ok: false, codigo: "db" });
  });
});
