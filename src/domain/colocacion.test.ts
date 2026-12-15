import { describe, expect, it } from "vitest";
import { esEtapaPrevia, leerDocumentos, leerEvaluacion, resumenEvaluacion } from "./colocacion";

const regla = (clave: string, cumple: boolean, activa = true) => ({ clave, regla: clave, requisito: "r", activa, cumple, detalle: "d" });

describe("leerEvaluacion", () => {
  it("lee el checklist de la base", () => {
    const e = leerEvaluacion({ reglas: [regla("ingreso", true), regla("buro", false)], cumple_todo: false });
    expect(e?.reglas).toHaveLength(2);
    expect(e?.cumpleTodo).toBe(false);
    expect(e && resumenEvaluacion(e)).toBe("1 de 2 reglas cumplidas");
  });
  it("las reglas desactivadas no cuentan en el resumen", () => {
    const e = leerEvaluacion({ reglas: [regla("ingreso", true), regla("buro", true, false)], cumple_todo: true })!;
    expect(resumenEvaluacion(e)).toBe("1 de 1 reglas cumplidas");
  });
  it("rechaza formas inválidas", () => {
    expect(leerEvaluacion(null)).toBeNull();
    expect(leerEvaluacion({})).toBeNull();
    expect(leerEvaluacion({ reglas: [{ clave: 1 }] })).toBeNull();
  });
});

describe("leerDocumentos / etapas", () => {
  it("ignora entradas sin path o tipo", () => {
    expect(leerDocumentos([{ tipo: "otro", path: "a/b", nombre: "x", subido_at: "2026-01-01" }, { tipo: "otro" }, null, 3])).toEqual([
      { tipo: "otro", path: "a/b", nombre: "x", subidoAt: "2026-01-01" },
    ]);
    expect(leerDocumentos("nada")).toEqual([]);
  });
  it("solo prospecto/documentos/evaluación se mueven a mano", () => {
    expect(["prospecto", "documentos", "evaluacion"].every(esEtapaPrevia)).toBe(true);
    expect(["aprobado", "rechazado", "contrato", "entregado"].some(esEtapaPrevia)).toBe(false);
  });
});
