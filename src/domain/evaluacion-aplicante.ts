// Espejo exacto de calcular_evaluacion() (migración 17). La base/Mongo calcula cumple / no cumple por regla;
// la DECISIÓN la toma siempre una persona. Sin edad, estado civil, hijos ni nacionalidad: solo estos campos.
import type { Evaluacion, ReglaEvaluada } from "./colocacion";

export type ReglasColocacion = { ingresoMultiplo: number; buroSinGraves: boolean; minReferencias: number; antiguedadMinMeses: number };
export const REGLAS_POR_DEFECTO: ReglasColocacion = { ingresoMultiplo: 3, buroSinGraves: true, minReferencias: 2, antiguedadMinMeses: 6 };

export type DatosEvaluables = {
  rentaPropuesta: number | null; ingresoMensualDeclarado: number | null; ingresoVerificado: boolean;
  buroResultado: string | null; referencias: unknown[]; antiguedadMeses: number | null;
};

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BURO: Record<string, string> = { sin_historial: "Sin historial crediticio", sin_atrasos: "Sin atrasos", atrasos_leves: "Atrasos leves" };

export function calcularEvaluacion(a: DatosEvaluables, r: ReglasColocacion): Evaluacion {
  const reglas: ReglaEvaluada[] = [];
  // 1) Ingreso ≥ N × renta
  {
    const activa = r.ingresoMultiplo > 0;
    let cumple: boolean, detalle: string;
    if (!activa) { cumple = true; detalle = "Regla desactivada"; }
    else if (a.rentaPropuesta == null) { cumple = false; detalle = "Falta capturar la renta propuesta"; }
    else if (a.ingresoMensualDeclarado == null) { cumple = false; detalle = "Falta capturar el ingreso mensual"; }
    else {
      const req = Math.round(r.ingresoMultiplo * a.rentaPropuesta * 100) / 100;
      cumple = Math.round(a.ingresoMensualDeclarado * 100) >= Math.round(r.ingresoMultiplo * a.rentaPropuesta * 100);
      detalle = `Ingreso $${fmt(a.ingresoMensualDeclarado)} vs. $${fmt(req)} requeridos${a.ingresoVerificado ? " (verificado)" : " (sin verificar)"}`;
    }
    reglas.push({ clave: "ingreso", regla: "Ingreso suficiente", requisito: `Ingreso mensual ≥ ${Number(r.ingresoMultiplo)}× la renta`, activa, cumple, detalle });
  }
  // 2) Buró sin atrasos graves
  {
    const activa = r.buroSinGraves;
    let cumple: boolean, detalle: string;
    if (!activa) { cumple = true; detalle = "Regla desactivada"; }
    else if (a.buroResultado == null) { cumple = false; detalle = "Falta el resultado de buró"; }
    else { cumple = a.buroResultado !== "atrasos_graves"; detalle = BURO[a.buroResultado] ?? "Atrasos graves"; }
    reglas.push({ clave: "buro", regla: "Buró sin atrasos graves", requisito: "Sin atrasos graves en buró", activa, cumple, detalle });
  }
  // 3) Referencias completas (nombre y teléfono)
  {
    const n = a.referencias.filter((x) => {
      const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return String(o.nombre ?? "").trim() !== "" && String(o.telefono ?? "").trim() !== "";
    }).length;
    const activa = r.minReferencias > 0;
    reglas.push({ clave: "referencias", regla: "Referencias", requisito: `Al menos ${r.minReferencias} referencias completas`, activa, cumple: n >= r.minReferencias, detalle: activa ? `${n} referencia(s) completa(s)` : "Regla desactivada" });
  }
  // 4) Antigüedad laboral
  {
    const activa = r.antiguedadMinMeses > 0;
    let cumple: boolean, detalle: string;
    if (!activa) { cumple = true; detalle = "Regla desactivada"; }
    else if (a.antiguedadMeses == null) { cumple = false; detalle = "Falta la antigüedad laboral"; }
    else { cumple = a.antiguedadMeses >= r.antiguedadMinMeses; detalle = `${a.antiguedadMeses} mes(es) en el empleo actual`; }
    reglas.push({ clave: "antiguedad", regla: "Antigüedad laboral", requisito: `Al menos ${r.antiguedadMinMeses} meses`, activa, cumple, detalle });
  }
  return { reglas, cumpleTodo: reglas.every((x) => x.cumple) };
}

/** Forma JSON (snake_case) que guarda `evaluacion_al_decidir` en la base y que `leerEvaluacion` entiende. */
export const evaluacionAJson = (e: Evaluacion) => ({ reglas: e.reglas, cumple_todo: e.cumpleTodo });
