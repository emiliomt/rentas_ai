import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { obtenerProveedorMensajeria } from "./index";

describe("obtenerProveedorMensajeria", () => {
  it("por defecto dry-run (no entrega real)", () => {
    const p = obtenerProveedorMensajeria({});
    expect(p.nombre).toBe("dry-run"); expect(p.entregaReal).toBe(false);
  });
  it("whatsapp_cloud existe; otro valor falla con mensaje claro", () => {
    expect(obtenerProveedorMensajeria({ MESSAGING_PROVIDER: "whatsapp_cloud" }).entregaReal).toBe(true);
    expect(() => obtenerProveedorMensajeria({ MESSAGING_PROVIDER: "twilio" })).toThrow(/no existe/);
  });
});
