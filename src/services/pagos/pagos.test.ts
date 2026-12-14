import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { clabeValida } from "@/lib/clabe";
import { firmarCuerpo, generarClabeMock, MockPaymentProvider, normalizarEvento } from "./mock";
import { ErrorWebhook } from "./proveedor";

const SECRETO = "secreto-de-prueba-0123456789abcdef";
const cab = (firma: string | null) => ({ get: (n: string) => (n.toLowerCase() === "x-anzu-signature" ? firma : null) });
const cuerpo = JSON.stringify({ referencia: "R1", clabe: "999001000000000013", monto: 8500, metodo: "spei", ordenante: "Ana" });

describe("generarClabeMock", () => {
  it("genera CLABE válidas y estables para la misma semilla", () => {
    for (const s of ["a", "b", "contrato-123", crypto.randomUUID()]) expect(clabeValida(generarClabeMock(s))).toBe(true);
    expect(generarClabeMock("x")).toBe(generarClabeMock("x"));
    expect(generarClabeMock("x", 1)).not.toBe(generarClabeMock("x", 0));
    expect(generarClabeMock("x")).toMatch(/^999003\d{12}$/);
  });
});

describe("normalizarEvento", () => {
  const base = { referencia: " R1 ", clabe: "9990 0100 0000 0000 13", monto: 1234.5 };
  it("normaliza y separa datos auxiliares", () => {
    const e = normalizarEvento({ ...base, ordenante: "Ana" });
    expect(e).toMatchObject({ referencia: "R1", clabe: "999001000000000013", monto: 1234.5, metodo: "spei" });
    expect(e.crudo).toEqual({ ordenante: "Ana" });
  });
  it.each([
    [{ ...base, referencia: "" }, "referencia"],
    [{ ...base, clabe: "123" }, "clabe"],
    [{ ...base, monto: 0 }, "monto"],
    [{ ...base, monto: -5 }, "monto"],
    [{ ...base, monto: 10.123 }, "monto"],
    [{ ...base, monto: "100" }, "monto"],
    [{ ...base, metodo: "bitcoin" }, "metodo"],
    [{ ...base, fecha: "mañana" }, "fecha"],
    [[1, 2], "objeto"],
  ])("rechaza %j", (entrada, texto) => {
    expect(() => normalizarEvento(entrada)).toThrowError(new RegExp(texto));
  });
});

describe("MockPaymentProvider.recibirWebhook", () => {
  const p = new MockPaymentProvider({ secreto: SECRETO });
  it("acepta una firma correcta", async () => {
    const e = await p.recibirWebhook(cab(firmarCuerpo(SECRETO, cuerpo)), cuerpo);
    expect(e.referencia).toBe("R1");
  });
  it("rechaza firma incorrecta o ausente (401)", async () => {
    await expect(p.recibirWebhook(cab("sha256=00"), cuerpo)).rejects.toMatchObject({ estado: 401 });
    await expect(p.recibirWebhook(cab(null), cuerpo)).rejects.toMatchObject({ estado: 401 });
    await expect(p.recibirWebhook(cab(firmarCuerpo("otro-secreto-de-prueba-0123456789", cuerpo)), cuerpo)).rejects.toBeInstanceOf(ErrorWebhook);
  });
  it("una firma válida de OTRO cuerpo no sirve", async () => {
    await expect(p.recibirWebhook(cab(firmarCuerpo(SECRETO, cuerpo)), cuerpo.replace("8500", "9500"))).rejects.toMatchObject({ estado: 401 });
  });
  it("sin secreto configurado el endpoint está deshabilitado (503)", async () => {
    await expect(new MockPaymentProvider().recibirWebhook(cab("x"), cuerpo)).rejects.toMatchObject({ estado: 503 });
    await expect(new MockPaymentProvider({ secreto: "corto" }).recibirWebhook(cab("x"), cuerpo)).rejects.toMatchObject({ estado: 503 });
  });
  it("cuerpo no JSON firmado: 400", async () => {
    await expect(p.recibirWebhook(cab(firmarCuerpo(SECRETO, "no-json")), "no-json")).rejects.toMatchObject({ estado: 400 });
  });
  it("asignarClabe devuelve una CLABE válida del proveedor mock", async () => {
    const r = await p.asignarClabe({ id: "c1" });
    expect(r.proveedor).toBe("mock");
    expect(clabeValida(r.clabe)).toBe(true);
  });
  it("consultarMovimiento usa la búsqueda inyectada", async () => {
    const m = { referencia: "R1", clabe: "x", monto: 1, resultado: null, recibidoEn: "2026-01-01" };
    expect(await new MockPaymentProvider({ buscarEvento: async (r) => (r === "R1" ? m : null) }).consultarMovimiento("R1")).toBe(m);
    expect(await p.consultarMovimiento("R1")).toBeNull();
  });
});
