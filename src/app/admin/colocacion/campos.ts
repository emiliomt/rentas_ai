import { ETIQUETA_DOCUMENTO, TIPOS_DOCUMENTO } from "@/domain/colocacion";
import type { Campo } from "@/components/crud/tipos";
import { ETIQUETA_BURO } from "../inquilinos/campos";
import { valoresDeFila } from "@/lib/crud";

/** Alta rápida de un aplicante. */
export const CAMPOS_APLICANTE_NUEVO: Campo[] = [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "off" },
  { nombre: "telefono", etiqueta: "Teléfono / WhatsApp", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "email", etiqueta: "Correo", tipo: "email", inputMode: "email", mitad: true },
  { nombre: "renta_propuesta", etiqueta: "Renta propuesta (MXN)", tipo: "text", inputMode: "decimal",
    ayuda: "Se usa para la regla de ingreso. Puedes cambiarla después." },
];

/**
 * Datos del aplicante. A propósito NO hay edad, estado civil, hijos ni nacionalidad: no se capturan ni se evalúan.
 */
export const CAMPOS_APLICANTE: Campo[] = [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "off" },
  { nombre: "telefono", etiqueta: "Teléfono / WhatsApp", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "email", etiqueta: "Correo", tipo: "email", inputMode: "email", mitad: true },
  { nombre: "renta_propuesta", etiqueta: "Renta propuesta (MXN)", tipo: "text", inputMode: "decimal", mitad: true },
  { nombre: "ingreso_mensual_declarado", etiqueta: "Ingreso mensual declarado (MXN)", tipo: "text", inputMode: "decimal", mitad: true },
  { nombre: "empleador", etiqueta: "Empleador", tipo: "text", mitad: true },
  { nombre: "antiguedad_meses", etiqueta: "Antigüedad laboral (meses)", tipo: "number", paso: "1", min: "0", max: "1200", inputMode: "numeric", mitad: true },
  { nombre: "buro_resultado", etiqueta: "Resultado de buró", tipo: "select", mitad: true,
    opciones: Object.entries(ETIQUETA_BURO).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
  { nombre: "ingreso_verificado", etiqueta: "Ingreso verificado con documentos", tipo: "checkbox", mitad: true },
  { nombre: "ref1_nombre", etiqueta: "Referencia 1 · nombre", tipo: "text", mitad: true },
  { nombre: "ref1_telefono", etiqueta: "Referencia 1 · teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "ref1_relacion", etiqueta: "Referencia 1 · relación", tipo: "text" },
  { nombre: "ref2_nombre", etiqueta: "Referencia 2 · nombre", tipo: "text", mitad: true },
  { nombre: "ref2_telefono", etiqueta: "Referencia 2 · teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "ref2_relacion", etiqueta: "Referencia 2 · relación", tipo: "text" },
  { nombre: "notas", etiqueta: "Notas internas", tipo: "textarea" },
];

const CLAVES = ["nombre", "telefono", "email", "renta_propuesta", "ingreso_mensual_declarado", "ingreso_verificado", "empleador", "antiguedad_meses", "buro_resultado", "notas"];
type Ref = { nombre?: string | null; telefono?: string | null; relacion?: string | null };

export function valoresAplicante(fila: Record<string, unknown>): Record<string, string> {
  const base = valoresDeFila(fila, CLAVES);
  const refs = (Array.isArray(fila.referencias) ? fila.referencias : []) as Ref[];
  ([1, 2] as const).forEach((n) => {
    base[`ref${n}_nombre`] = refs[n - 1]?.nombre ?? "";
    base[`ref${n}_telefono`] = refs[n - 1]?.telefono ?? "";
    base[`ref${n}_relacion`] = refs[n - 1]?.relacion ?? "";
  });
  return base;
}

export const CAMPOS_DOCUMENTO: Campo[] = [
  { nombre: "tipo", etiqueta: "Tipo de documento", tipo: "select", requerido: true, mitad: true,
    opciones: TIPOS_DOCUMENTO.map((valor) => ({ valor, etiqueta: ETIQUETA_DOCUMENTO[valor] })) },
  { nombre: "archivo", etiqueta: "Archivo (PDF o imagen, máx. 10 MB)", tipo: "file", accept: "application/pdf,image/*", requerido: true, mitad: true },
];

export const CAMPOS_MOTIVO_APROBAR: Campo[] = [
  { nombre: "motivo", etiqueta: "Nota de la aprobación", tipo: "textarea",
    ayuda: "Obligatoria si el aplicante no cumple todas las reglas: escribe por qué se aprueba de todos modos." },
];

export const camposConversion = (): Campo[] => [
  { nombre: "renta_mensual", etiqueta: "Renta mensual (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
  { nombre: "deposito", etiqueta: "Depósito (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
  { nombre: "dia_pago", etiqueta: "Día de pago (1–28)", tipo: "number", paso: "1", min: "1", max: "28", inputMode: "numeric", requerido: true, mitad: true },
  { nombre: "fecha_inicio", etiqueta: "Inicio del contrato", tipo: "date", requerido: true, mitad: true },
  { nombre: "fecha_fin", etiqueta: "Fin del contrato", tipo: "date", requerido: true, mitad: true },
];
