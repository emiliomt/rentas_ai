/**
 * Colocación de inquilinos (Fase 5). Etiquetas, etapas y lectura del checklist que calcula la base
 * (evaluate_applicant). La base es la única fuente de verdad de las reglas: aquí solo se presenta.
 *
 * Criterios PERMITIDOS: ingreso vs. renta, buró, referencias y antigüedad laboral.
 * Criterios PROHIBIDOS (no se capturan, no se guardan, no se evalúan): edad, estado civil, hijos, nacionalidad
 * y cualquier otro dato de persona protegido.
 */

export const ETAPAS = ["prospecto", "documentos", "evaluacion", "aprobado", "rechazado", "contrato", "entregado"] as const;
export type Etapa = (typeof ETAPAS)[number];

export const ETIQUETA_ETAPA: Record<Etapa, string> = {
  prospecto: "Prospecto", documentos: "Documentos", evaluacion: "Evaluación", aprobado: "Aprobado",
  rechazado: "Rechazado", contrato: "Contrato", entregado: "Entregado",
};
export const TONO_ETAPA: Record<Etapa, "gris" | "azul" | "ambar" | "verde" | "rojo"> = {
  prospecto: "gris", documentos: "azul", evaluacion: "ambar", aprobado: "verde", rechazado: "rojo", contrato: "verde", entregado: "verde",
};

/** Etapas que se pueden mover a mano (aprobar / rechazar es una decisión, no un cambio de etapa). */
export const ETAPAS_PREVIAS: readonly Etapa[] = ["prospecto", "documentos", "evaluacion"];
export const esEtapaPrevia = (e: string): boolean => (ETAPAS_PREVIAS as readonly string[]).includes(e);

export const TIPOS_DOCUMENTO = ["identificacion", "comprobante_ingresos", "comprobante_domicilio", "buro", "carta_laboral", "otro"] as const;
export const ETIQUETA_DOCUMENTO: Record<(typeof TIPOS_DOCUMENTO)[number], string> = {
  identificacion: "Identificación oficial", comprobante_ingresos: "Comprobante de ingresos", comprobante_domicilio: "Comprobante de domicilio",
  buro: "Reporte de buró", carta_laboral: "Carta laboral", otro: "Otro",
};

export type ReglaEvaluada = { clave: string; regla: string; requisito: string; activa: boolean; cumple: boolean; detalle: string };
export type Evaluacion = { reglas: ReglaEvaluada[]; cumpleTodo: boolean };

/** JSON de evaluate_applicant / evaluacion_al_decidir → tipo seguro. Devuelve null si no tiene la forma esperada. */
export function leerEvaluacion(valor: unknown): Evaluacion | null {
  if (!valor || typeof valor !== "object") return null;
  const v = valor as { reglas?: unknown; cumple_todo?: unknown };
  if (!Array.isArray(v.reglas)) return null;
  const reglas: ReglaEvaluada[] = [];
  for (const r of v.reglas) {
    if (!r || typeof r !== "object") return null;
    const x = r as Record<string, unknown>;
    if (typeof x.clave !== "string" || typeof x.cumple !== "boolean") return null;
    reglas.push({
      clave: x.clave, regla: String(x.regla ?? x.clave), requisito: String(x.requisito ?? ""),
      activa: x.activa !== false, cumple: x.cumple, detalle: String(x.detalle ?? ""),
    });
  }
  return { reglas, cumpleTodo: v.cumple_todo === true };
}

/** «3 de 4 reglas cumplidas» (solo cuenta las que están activas). */
export function resumenEvaluacion(e: Evaluacion): string {
  const activas = e.reglas.filter((r) => r.activa);
  return `${activas.filter((r) => r.cumple).length} de ${activas.length} reglas cumplidas`;
}

/** Documento registrado en el aplicante (jsonb). Descarta lo que no tenga forma. */
export type DocumentoAplicante = { tipo: string; path: string; nombre: string; subidoAt: string | null };
export function leerDocumentos(valor: unknown): DocumentoAplicante[] {
  if (!Array.isArray(valor)) return [];
  return valor.flatMap((d) => {
    if (!d || typeof d !== "object") return [];
    const x = d as Record<string, unknown>;
    if (typeof x.path !== "string" || typeof x.tipo !== "string") return [];
    return [{ tipo: x.tipo, path: x.path, nombre: typeof x.nombre === "string" ? x.nombre : "archivo", subidoAt: typeof x.subido_at === "string" ? x.subido_at : null }];
  });
}
