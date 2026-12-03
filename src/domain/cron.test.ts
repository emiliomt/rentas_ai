import { describe, expect, it } from "vitest";
import { planearCargos, venceDelPeriodo, type ContratoParaCargo } from "./cargos-mensuales";
import { mensajeRecordatorio, recordatoriosDelDia, telefonoWhatsApp, tocaRecordarAtraso, type CargoParaRecordatorio } from "./recordatorios";

const contrato = (o: Partial<ContratoParaCargo> = {}): ContratoParaCargo => ({
  id: "k1", estado: "activo", renta_mensual: 8500, dia_pago: 5, fecha_inicio: "2026-01-01", fecha_fin: "2026-12-31", ...o,
});

describe("planearCargos", () => {
  it("crea el cargo con monto y vencimiento (día 1 + día de pago − 1)", () => {
    const { nuevos } = planearCargos([contrato({ renta_mensual: "8500.50", dia_pago: 10 })], "2026-12-01", new Set());
    expect(nuevos).toEqual([{ contrato_id: "k1", periodo: "2026-12-01", monto: 8500.5, vence: "2026-12-10" }]);
    expect(venceDelPeriodo("2027-02-01", 28)).toBe("2027-02-28");
    expect(venceDelPeriodo("2026-12-01", 1)).toBe("2026-12-01");
  });
  it("solo contratos activos", () => {
    const r = planearCargos(["borrador", "terminado", "cancelado"].map((estado, i) => contrato({ id: `k${i}`, estado })), "2026-06-01", new Set());
    expect(r.nuevos).toHaveLength(0);
    expect(r.omitidos.every((o) => o.motivo === "no-activo")).toBe(true);
  });
  it("es idempotente: no repite lo que ya existe", () => {
    const r = planearCargos([contrato({ id: "a" }), contrato({ id: "b" })], "2026-06-01", new Set(["a"]));
    expect(r.nuevos.map((n) => n.contrato_id)).toEqual(["b"]);
    expect(r.omitidos).toEqual([{ contratoId: "a", motivo: "ya-existia" }]);
  });
  it("respeta la vigencia: el vencimiento debe caer entre inicio y fin (inclusive)", () => {
    const p = "2026-06-01"; // día de pago 5 → vence 2026-06-05
    expect(planearCargos([contrato({ fecha_inicio: "2026-06-05" })], p, new Set()).nuevos).toHaveLength(1);   // inicia justo el día de pago
    expect(planearCargos([contrato({ fecha_inicio: "2026-06-06" })], p, new Set()).nuevos).toHaveLength(0);   // inicia después: se cobra a la firma
    expect(planearCargos([contrato({ fecha_fin: "2026-06-05" })], p, new Set()).nuevos).toHaveLength(1);      // termina justo el día de pago
    expect(planearCargos([contrato({ fecha_fin: "2026-06-04" })], p, new Set()).nuevos).toHaveLength(0);      // terminó antes
    expect(planearCargos([contrato({ fecha_inicio: "2026-06-10" })], p, new Set()).omitidos[0]?.motivo).toBe("vence-antes-del-inicio");
    expect(planearCargos([contrato({ fecha_fin: "2026-05-31" })], p, new Set()).omitidos[0]?.motivo).toBe("vence-despues-del-fin");
  });
  it("un contrato repetido en la entrada no duplica el cargo", () => {
    expect(planearCargos([contrato(), contrato()], "2026-06-01", new Set()).nuevos).toHaveLength(1);
  });
  it("cambio de año y febrero", () => {
    expect(planearCargos([contrato({ fecha_fin: "2027-12-31", dia_pago: 28 })], "2027-02-01", new Set()).nuevos[0]?.vence).toBe("2027-02-28");
    expect(planearCargos([contrato({ fecha_fin: "2027-12-31" })], "2027-01-01", new Set()).nuevos[0]?.vence).toBe("2027-01-05");
  });
});

const cargo = (o: Partial<CargoParaRecordatorio> = {}): CargoParaRecordatorio => ({
  id: "c1", monto: 8500, vence: "2026-12-10", periodo: "2026-12-01", pagos: [], propiedad: "Torre MTY", unidad: "Depto 101",
  inquilino: "Ana Lucía Ramos", telefono: "81 1234 5678", ...o,
});
const HOY = "2026-12-10";

describe("recordatoriosDelDia", () => {
  it("aviso previo exactamente N días antes; vence hoy; atraso con cadencia", () => {
    const cs = [
      cargo({ id: "previo", vence: "2026-12-13" }),   // en 3 días
      cargo({ id: "no-previo", vence: "2026-12-12" }),// en 2 días: no toca
      cargo({ id: "hoy", vence: HOY }),
      cargo({ id: "atraso1", vence: "2026-12-09" }),
      cargo({ id: "atraso2", vence: "2026-12-08" }),  // 2 días: no toca
      cargo({ id: "atraso3", vence: "2026-12-07" }),
      cargo({ id: "atraso7", vence: "2026-12-03" }),
      cargo({ id: "atraso14", vence: "2026-11-26" }),
      cargo({ id: "atraso10", vence: "2026-11-30" }), // 10 días: no toca
    ];
    const r = recordatoriosDelDia(cs, HOY, { diasAviso: 3 });
    expect(r.map((x) => x.cargoId).sort()).toEqual(["atraso1", "atraso14", "atraso3", "atraso7", "hoy", "previo"]);
    expect(r.find((x) => x.cargoId === "previo")?.tipo).toBe("aviso_previo");
    expect(r.find((x) => x.cargoId === "hoy")?.tipo).toBe("vence_hoy");
    expect(r.find((x) => x.cargoId === "atraso14")).toMatchObject({ tipo: "atrasado", diasAtraso: 14 });
  });
  it("ordena: atrasados (más días primero), vencen hoy, aviso previo", () => {
    const r = recordatoriosDelDia([cargo({ id: "p", vence: "2026-12-13" }), cargo({ id: "h" }), cargo({ id: "a1", vence: "2026-12-09" }), cargo({ id: "a7", vence: "2026-12-03" })], HOY, { diasAviso: 3 });
    expect(r.map((x) => x.cargoId)).toEqual(["a7", "a1", "h", "p"]);
  });
  it("excluye lo pagado y usa el saldo en pagos parciales", () => {
    const pagado = cargo({ id: "pagado", pagos: [{ monto: 8500 }] });
    const parcial = cargo({ id: "parcial", pagos: [{ monto: "3000.00" }] });
    const r = recordatoriosDelDia([pagado, parcial], HOY, { diasAviso: 3 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ cargoId: "parcial", saldo: 550_000 });
  });
  it("diasAviso = 0 desactiva el aviso previo (vence hoy sigue)", () => {
    const r = recordatoriosDelDia([cargo({ id: "p", vence: "2026-12-10" }), cargo({ id: "q", vence: "2026-12-13" })], HOY, { diasAviso: 0 });
    expect(r.map((x) => x.cargoId)).toEqual(["p"]);
  });
  it("cadencia de atraso: 1, 3, 7 y cada 7", () => {
    const toca = Array.from({ length: 30 }, (_, i) => i + 1).filter(tocaRecordarAtraso);
    expect(toca).toEqual([1, 3, 7, 14, 21, 28]);
  });
});

describe("telefonoWhatsApp", () => {
  it("normaliza números de México al formato de wa.me", () => {
    expect(telefonoWhatsApp("81 1234 5678")).toBe("528112345678");
    expect(telefonoWhatsApp("(81) 1234-5678")).toBe("528112345678");
    expect(telefonoWhatsApp("+52 81 1234 5678")).toBe("528112345678");
    expect(telefonoWhatsApp("+52 1 81 1234 5678")).toBe("528112345678");
    expect(telefonoWhatsApp("+1 415 555 2671")).toBe("14155552671");
  });
  it("rechaza lo inservible", () => {
    for (const t of [null, undefined, "", "abc", "12345", "811234567"]) expect(telefonoWhatsApp(t as string)).toBeNull();
  });
});

describe("mensajeRecordatorio", () => {
  const rec = (c: Partial<CargoParaRecordatorio>, hoy: string, diasAviso = 3) => recordatoriosDelDia([cargo(c)], hoy, { diasAviso })[0]!;
  it("aviso previo: nombre, renta, monto y fecha", () => {
    const t = mensajeRecordatorio(rec({ vence: "2026-12-13" }, HOY));
    expect(t).toContain("Hola Ana,");
    expect(t).toContain("la renta de diciembre de 2026 de Torre MTY · Depto 101");
    expect(t).toContain("$8,500.00");
    expect(t).toContain("13 dic 2026");
    expect(t).toContain("en 3 días");
    expect(t).toContain("comprobante");
  });
  it("vence hoy", () => {
    expect(mensajeRecordatorio(rec({}, HOY))).toContain("Hoy vence la renta de diciembre de 2026");
  });
  it("atrasado: saldo (no el monto total) y días, sin amenazas", () => {
    const t = mensajeRecordatorio(rec({ vence: "2026-12-03", pagos: [{ monto: 3000 }] }, HOY));
    expect(t).toContain("saldo pendiente de $5,500.00");
    expect(t).toContain("7 días de atraso");
    expect(t).not.toMatch(/demanda|recargo|multa|legal/i);
  });
  it("singular en 1 día y datos de pago opcionales", () => {
    const uno = mensajeRecordatorio(rec({ vence: "2026-12-09" }, HOY));
    expect(uno).toContain("1 día de atraso");
    expect(uno).not.toContain("Datos para tu pago");
    const con = mensajeRecordatorio(rec({ vence: "2026-12-09" }, HOY), { datosPago: "  BBVA · CLABE 0123  " });
    expect(con).toContain("Datos para tu pago:\nBBVA · CLABE 0123");
    expect(mensajeRecordatorio(rec({ vence: "2026-12-09" }, HOY), { datosPago: "   " })).not.toContain("Datos para tu pago");
  });
});
