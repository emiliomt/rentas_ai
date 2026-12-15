import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import type { DocumentoAplicante, Etapa, Evaluacion } from "@/domain/colocacion";

export type BuroResultado = "sin_historial" | "sin_atrasos" | "atrasos_leves" | "atrasos_graves";
export type Aplicante = {
  id: string; unidadId: string; etapa: Etapa; nombre: string; telefono: string | null; email: string | null; rentaPropuesta: number | null;
  ingresoMensualDeclarado: number | null; ingresoVerificado: boolean; empleador: string | null; antiguedadMeses: number | null; buroResultado: BuroResultado | null;
  referencias: Record<string, unknown>[]; documentos: DocumentoAplicante[]; notas: string | null;
  decididoPor: string | null; decididoEn: string | null; decisionMotivo: string | null; evaluacionAlDecidir: Evaluacion | null;
  inquilinoId: string | null; contratoId: string | null;
};
export type EntradaAplicante = { unidadId: string; nombre: string; telefono?: string | null; email?: string | null; rentaPropuesta?: number | null };
/** Únicas llaves que se pueden capturar (cualquier otra se rechaza: nada de edad, estado civil, hijos ni nacionalidad). */
export const CAMPOS_APLICANTE = [
  "nombre", "telefono", "email", "renta_propuesta", "ingreso_mensual_declarado", "ingreso_verificado", "empleador", "antiguedad_meses", "buro_resultado", "referencias", "notas",
] as const;
export type DatosAplicante = Partial<{
  nombre: string; telefono: string | null; email: string | null; renta_propuesta: number | null; ingreso_mensual_declarado: number | null; ingreso_verificado: boolean;
  empleador: string | null; antiguedad_meses: number | null; buro_resultado: BuroResultado | null; referencias: Record<string, unknown>[]; notas: string | null;
}>;
export type DatosContrato = { renta: number; deposito: number; diaPago: number; fechaInicio: string; fechaFin: string };

export const MINUTOS_COLOCACION = {
  placement_started: 1, placement_stopped: 0.5, applicant_created: 3, applicant_updated: 0, applicant_document_added: 1, applicant_document_removed: 0,
  applicant_stage_changed: 0.5, applicant_approved: 5, applicant_rejected: 3, applicant_converted: 15, applicant_delivered: 5,
} as const;

/**
 * Colocación de inquilinos. Los aplicantes son datos personales de terceros: SOLO un administrador los ve.
 * Todas las escrituras son de personas (`Ejecutor.tipo === "usuario"`); un agente recibe `solo_humano`.
 */
export interface RepoColocacion {
  listar(actor: Actor, filtro?: { unidadId?: string; etapa?: Etapa }): Promise<Aplicante[]>;
  obtener(actor: Actor, id: string): Promise<Aplicante | null>;
  evaluar(actor: Actor, id: string): Promise<Evaluacion>;
  fijarColocacion(quien: Ejecutor, unidadId: string, activa: boolean): Promise<void>;
  crear(quien: Ejecutor, d: EntradaAplicante): Promise<string>;
  actualizar(quien: Ejecutor, id: string, datos: DatosAplicante): Promise<void>;
  moverEtapa(quien: Ejecutor, id: string, etapa: "prospecto" | "documentos" | "evaluacion"): Promise<void>;
  agregarDocumento(quien: Ejecutor, id: string, d: { tipo: string; path: string; nombre?: string | null }): Promise<void>;
  /** Devuelve el path para que la app borre el archivo del almacenamiento (null si no existía). */
  quitarDocumento(quien: Ejecutor, id: string, path: string): Promise<string | null>;
  decidir(quien: Ejecutor, id: string, decision: "aprobado" | "rechazado", motivo?: string | null): Promise<void>;
  convertirAContrato(quien: Ejecutor, id: string, d: DatosContrato): Promise<{ inquilinoId: string; contratoId: string }>;
  marcarEntregado(quien: Ejecutor, id: string): Promise<void>;
}
