import { describe, expect, it } from "vitest";
import { IngestaManual, SIN_DATOS, type EntradaIngesta } from "./ingesta-comprobantes";

const entrada = (o: Partial<EntradaIngesta> = {}): EntradaIngesta => ({
  origen: "manual", archivo: { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), mimeType: "application/pdf", nombre: "spei.pdf" },
  recibidoEn: "2026-12-02T15:00:00Z", ...o,
});

describe("IngestaManual (contrato de la ingesta de comprobantes)", () => {
  it("procesar deja siempre una propuesta pendiente de revisión, sin datos extraídos ni candidatos", async () => {
    const p = await new IngestaManual(() => "p-1").procesar(entrada({ origen: "whatsapp", remitente: "528112345678" }));
    expect(p).toMatchObject({ id: "p-1", estado: "pendiente_revision", extraido: SIN_DATOS, candidatos: [] });
    expect(p.entrada).toMatchObject({ origen: "whatsapp", remitente: "528112345678", archivoNombre: "spei.pdf" });
  });
  it("no conserva los bytes del archivo en la propuesta (solo metadatos)", async () => {
    const p = await new IngestaManual().procesar(entrada());
    expect(JSON.stringify(p)).not.toContain("bytes");
    expect("archivo" in p.entrada).toBe(false);
  });
  it("no registra nada: revisar() es un no-op que explica por qué", async () => {
    const r = await new IngestaManual().revisar();
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Cobranza o Gastos") });
  });
  it("cada propuesta recibe un id distinto y los datos por defecto no se comparten entre propuestas", async () => {
    const s = new IngestaManual();
    const [a, b] = await Promise.all([s.procesar(entrada()), s.procesar(entrada())]);
    expect(a.id).not.toBe(b.id);
    a.extraido.monto = 999;
    expect(b.extraido.monto).toBeNull();
    expect(SIN_DATOS.monto).toBeNull();
  });
});
