import { describe, expect, it } from "vitest";
import { diasAtraso, morosos, pagadoCentavos, porVencer, resumenMes, saldoCentavos, type CargoBase } from "./cobranza";
import { capitalizar, finDeMes, mesDeParametro, sumarDias, sumarMeses } from "@/lib/dates";
import { gastoCrearSchema, gastoEditarSchema, incidenciaCrearSchema, incidenciaEditarSchema, pagoSchema } from "@/lib/validation/operacion";

const cargo = (o: Partial<CargoBase> & { contratoId?: string } = {}) =>
  ({ id: "c", monto: 10000, vence: "2026-12-05", estado: "pendiente" as const, pagos: [], contratoId: "k1", ...o });

describe("cargos", () => {
  it("pagado y saldo en centavos, sin flotantes", () => {
    const c = cargo({ monto: "8500.10", pagos: [{ monto: 0.1 }, { monto: "0.2" }] });
    expect(pagadoCentavos(c)).toBe(30);
    expect(saldoCentavos(c)).toBe(849980);
    expect(saldoCentavos(cargo({ pagos: [{ monto: 12000 }] }))).toBe(0); // nunca negativo
  });
  it("días de atraso", () => {
    expect(diasAtraso("2026-12-05", "2026-12-20")).toBe(15);
    expect(diasAtraso("2026-12-05", "2026-12-05")).toBe(0);
    expect(diasAtraso("2026-12-05", "2026-12-01")).toBe(0);
  });
});

describe("resumenMes", () => {
  it("esperado vs cobrado y avance", () => {
    const r = resumenMes([
      cargo({ monto: 10000, estado: "pagado", pagos: [{ monto: 10000 }] }),
      cargo({ monto: 8000, estado: "parcial", pagos: [{ monto: 3000 }] }),
      cargo({ monto: 12000, estado: "vencido" }),
    ]);
    expect(r.esperado).toBe(3_000_000);
    expect(r.cobrado).toBe(1_300_000);
    expect(r.porCobrar).toBe(1_700_000);
    expect(r.avance).toBe(43);
    expect(r.porEstado).toEqual({ pendiente: 0, pagado: 1, parcial: 1, vencido: 1 });
  });
  it("sin cargos no divide entre cero", () => {
    expect(resumenMes([])).toMatchObject({ esperado: 0, cobrado: 0, avance: 0 });
  });
});

describe("morosos", () => {
  it("agrupa por contrato, ordena por atraso y excluye no vencidos", () => {
    const lista = morosos(
      [
        cargo({ id: "a", contratoId: "k1", estado: "vencido", vence: "2026-10-05", monto: 5000 }),
        cargo({ id: "b", contratoId: "k1", estado: "vencido", vence: "2026-11-05", monto: 5000, pagos: [{ monto: 2000 }] }),
        cargo({ id: "c", contratoId: "k2", estado: "vencido", vence: "2026-11-20", monto: 7000 }),
        cargo({ id: "d", contratoId: "k3", estado: "pendiente", vence: "2026-12-05" }),
        cargo({ id: "e", contratoId: "k4", estado: "pagado", vence: "2026-10-01", pagos: [{ monto: 10000 }] }),
      ],
      "2026-12-01",
    );
    expect(lista.map((m) => m.contratoId)).toEqual(["k1", "k2"]);
    expect(lista[0]).toMatchObject({ saldo: 800_000, dias: 57 });
    expect(lista[0]!.cargos).toHaveLength(2);
    expect(lista[1]).toMatchObject({ saldo: 700_000, dias: 11 });
  });
});

describe("porVencer", () => {
  const cs = [
    { id: 1, estado: "activo", fecha_fin: "2026-12-01" },  // hoy: cuenta
    { id: 2, estado: "activo", fecha_fin: "2027-01-30" },  // hoy + 60: cuenta
    { id: 3, estado: "activo", fecha_fin: "2027-01-31" },  // hoy + 61: no
    { id: 4, estado: "activo", fecha_fin: "2026-11-30" },  // ya venció: no (otra lista)
    { id: 5, estado: "terminado", fecha_fin: "2026-12-15" },
    { id: 6, estado: "activo", fecha_fin: "2026-12-20" },
  ];
  it("ventana de 60 días inclusiva, solo activos, ordenados", () => {
    expect(porVencer(cs, "2026-12-01").map((c) => c.id)).toEqual([1, 6, 2]);
  });
});

describe("fechas de periodo", () => {
  it("sumarMeses cruza años", () => {
    expect(sumarMeses("2026-12-01", 1)).toBe("2027-01-01");
    expect(sumarMeses("2026-01-01", -1)).toBe("2025-12-01");
    expect(sumarMeses("2026-03-01", 0)).toBe("2026-03-01");
  });
  it("mes de parámetro, fin de mes y días", () => {
    expect(mesDeParametro("2026-03")).toBe("2026-03-01");
    expect(mesDeParametro("2026-13")).toBeNull();
    expect(mesDeParametro("marzo")).toBeNull();
    expect(mesDeParametro(undefined)).toBeNull();
    expect(finDeMes("2026-02-10")).toBe("2026-02-28");
    expect(finDeMes("2028-02-01")).toBe("2028-02-29");
    expect(sumarDias("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("capitalizar", () => {
  it("solo la primera letra", () => {
    expect(capitalizar("diciembre de 2026")).toBe("Diciembre de 2026");
    expect(capitalizar("")).toBe("");
  });
});

describe("pagoSchema", () => {
  const s = pagoSchema({ saldoCentavos: 850_000, hoy: "2026-12-01" });
  const ok = { monto: "8,500.00", fecha: "2026-12-01", metodo: "transferencia" };
  it("acepta el saldo exacto y rechaza excederlo por un centavo", () => {
    expect(s.safeParse(ok).success).toBe(true);
    const r = s.safeParse({ ...ok, monto: "8500.01" });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toContain("Excede el saldo");
  });
  it("monto 0, fecha futura y método inválido", () => {
    expect(s.safeParse({ ...ok, monto: "0" }).success).toBe(false);
    expect(s.safeParse({ ...ok, fecha: "2026-12-02" }).success).toBe(false);
    expect(s.safeParse({ ...ok, metodo: "cheque" }).success).toBe(false);
  });
});

describe("gasto e incidencia", () => {
  const U = "c1000000-0000-4000-8000-000000000001";
  const gasto = { unidad_id: U, concepto: "Pintura", categoria: "mantenimiento", monto: "1,850.50", fecha: "2026-11-30", proveedor: "", cobrar_a_propietario: "on" };
  it("gasto: normaliza, proveedor vacío → null, checkbox", () => {
    const r = gastoCrearSchema("2026-12-01").parse(gasto);
    expect(r).toMatchObject({ monto: 1850.5, proveedor: null, cobrar_a_propietario: true });
    expect(gastoCrearSchema("2026-12-01").parse({ ...gasto, cobrar_a_propietario: undefined }).cobrar_a_propietario).toBe(false);
  });
  it("gasto: rechaza categoría inválida, monto 0 y fecha futura", () => {
    expect(gastoCrearSchema("2026-12-01").safeParse({ ...gasto, categoria: "viaje" }).success).toBe(false);
    expect(gastoCrearSchema("2026-12-01").safeParse({ ...gasto, monto: "0" }).success).toBe(false);
    expect(gastoCrearSchema("2026-12-01").safeParse({ ...gasto, fecha: "2026-12-02" }).success).toBe(false);
  });
  it("gasto: editar no acepta cambiar la unidad", () => {
    expect("unidad_id" in gastoEditarSchema("2026-12-01").parse({ ...gasto, unidad_id: "x" })).toBe(false);
  });
  it("incidencia: crear no trae estado; editar no cambia unidad", () => {
    const base = { unidad_id: U, descripcion: "Fuga", prioridad: "alta", estado: "en_proceso" };
    expect("estado" in incidenciaCrearSchema.parse(base)).toBe(false);
    expect(incidenciaEditarSchema.parse(base)).toMatchObject({ estado: "en_proceso" });
    expect(incidenciaCrearSchema.safeParse({ ...base, prioridad: "ninguna" }).success).toBe(false);
  });
});
