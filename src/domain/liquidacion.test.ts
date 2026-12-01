import { describe, expect, it } from "vitest";
import { calcularLiquidacion, liquidacionDesactualizada, saldoArrastrado, sinMovimientos } from "./liquidacion";

const pagos = (...m: number[]) => m.map((monto) => ({ monto }));
const gastos = (...m: number[]) => m.map((monto) => ({ monto, cobrar_a_propietario: true }));

describe("calcularLiquidacion", () => {
  it("coincide con las liquidaciones del seed (María 5 %, Jorge 4.5 %)", () => {
    const maria = calcularLiquidacion({ pagos: pagos(8500, 7500, 14500), gastos: gastos(1850, 4200), comisionPct: 5 });
    expect(maria).toMatchObject({ rentasCobradas: 30500, comision: 1525, gastos: 6050, neto: 22925, saldoAnterior: 0 });
    const jorge = calcularLiquidacion({ pagos: pagos(12000, 11500, 13000), gastos: gastos(780), comisionPct: 4.5 });
    expect(jorge).toMatchObject({ rentasCobradas: 36500, comision: 1642.5, gastos: 780, neto: 34077.5 });
  });

  it("redondea la comisión al centavo, mitad hacia arriba", () => {
    expect(calcularLiquidacion({ pagos: pagos(0.1), gastos: [], comisionPct: 5 }).comision).toBe(0.01);       // 0.005 → 0.01
    expect(calcularLiquidacion({ pagos: pagos(1000.01), gastos: [], comisionPct: 5 }).comision).toBe(50);     // 50.0005 → 50.00
    expect(calcularLiquidacion({ pagos: pagos(100.1), gastos: [], comisionPct: 4.5 }).comision).toBe(4.5);    // 4.5045 → 4.50
    expect(calcularLiquidacion({ pagos: pagos(333.33), gastos: [], comisionPct: 5 }).comision).toBe(16.67);   // 16.6665 → 16.67
  });

  it("no acumula error de flotante con muchos pagos pequeños", () => {
    const r = calcularLiquidacion({ pagos: Array.from({ length: 1000 }, () => ({ monto: 0.1 })), gastos: [], comisionPct: 5 });
    expect(r.rentasCobradas).toBe(100);
    expect(r.comision).toBe(5);
    expect(r.neto).toBe(95);
  });

  it("acepta montos como texto (numeric de Postgres) y comisión con 2 decimales", () => {
    const r = calcularLiquidacion({ pagos: [{ monto: "8500.00" }], gastos: [{ monto: "320.50" }], comisionPct: "4.55" });
    expect(r.comision).toBe(386.75);
    expect(r.neto).toBe(7792.75);
    expect(r.comisionPct).toBe(4.55);
  });

  it("solo descuenta los gastos que se cobran al propietario", () => {
    const r = calcularLiquidacion({
      pagos: pagos(10000),
      gastos: [{ monto: 1000, cobrar_a_propietario: true }, { monto: 400, cobrar_a_propietario: false }, { monto: 100 }],
      comisionPct: 5,
    });
    expect(r.gastos).toBe(1100); // el que no trae la bandera cuenta (la consulta ya filtra); el `false` no
    expect(r.neto).toBe(8400);
  });

  it("neto negativo (gastos > cobrado) y arrastre al mes siguiente", () => {
    const mes1 = calcularLiquidacion({ pagos: pagos(1000), gastos: gastos(3000), comisionPct: 5 });
    expect(mes1).toMatchObject({ comision: 50, neto: -2050 });
    const saldo = saldoArrastrado({ neto: mes1.neto });
    expect(saldo).toBe(-2050);
    const mes2 = calcularLiquidacion({ pagos: pagos(10000), gastos: [], comisionPct: 5, saldoAnterior: saldo });
    expect(mes2).toMatchObject({ comision: 500, saldoAnterior: -2050, neto: 7450 });
  });

  it("un neto positivo no se arrastra; sin liquidación previa tampoco", () => {
    expect(saldoArrastrado({ neto: 5000 })).toBe(0);
    expect(saldoArrastrado({ neto: "0" })).toBe(0);
    expect(saldoArrastrado(null)).toBe(0);
    expect(saldoArrastrado(undefined)).toBe(0);
  });

  it("cuadra siempre con la restricción de la base (neto = cobrado − comisión − gastos + saldo)", () => {
    for (const [p, g, pct, s] of [[12345.67, 321.09, 5, 0], [999.99, 0.01, 4.55, -10.5], [0, 0, 5, 0], [1, 5, 7.25, -3]] as const) {
      const r = calcularLiquidacion({ pagos: pagos(p), gastos: gastos(g), comisionPct: pct, saldoAnterior: s });
      expect(Math.round(r.neto * 100)).toBe(Math.round((r.rentasCobradas - r.comision - r.gastos + r.saldoAnterior) * 100));
    }
  });
});

describe("liquidacionDesactualizada / sinMovimientos", () => {
  const actual = calcularLiquidacion({ pagos: pagos(1000), gastos: gastos(100), comisionPct: 5 });
  const guardada = { rentas_cobradas: "1000.00", comision_pct: "5.00", gastos: "100.00", saldo_anterior: "0.00" };
  it("detecta cambios en cobrado, gastos, comisión o saldo", () => {
    expect(liquidacionDesactualizada(guardada, actual)).toBe(false);
    expect(liquidacionDesactualizada({ ...guardada, rentas_cobradas: 900 }, actual)).toBe(true);
    expect(liquidacionDesactualizada({ ...guardada, gastos: 99.99 }, actual)).toBe(true);
    expect(liquidacionDesactualizada({ ...guardada, comision_pct: 4.5 }, actual)).toBe(true);
    expect(liquidacionDesactualizada({ ...guardada, saldo_anterior: -1 }, actual)).toBe(true);
  });
  it("sin movimientos", () => {
    expect(sinMovimientos(calcularLiquidacion({ pagos: [], gastos: [], comisionPct: 5 }))).toBe(true);
    expect(sinMovimientos(actual)).toBe(false);
    expect(sinMovimientos(calcularLiquidacion({ pagos: [], gastos: gastos(1), comisionPct: 5 }))).toBe(false);
  });
});
