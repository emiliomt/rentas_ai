import type { Campo } from "@/components/crud/tipos";
import { valoresDeFila } from "@/lib/crud";

export const CLAVES_INQUILINO = [
  "nombre", "telefono", "email", "aval_texto", "ingreso_mensual_declarado", "ingreso_verificado", "empleador", "antiguedad_meses", "buro_resultado",
];

export const ETIQUETA_BURO: Record<string, string> = {
  sin_historial: "Sin historial crediticio", sin_atrasos: "Sin atrasos", atrasos_leves: "Atrasos leves", atrasos_graves: "Atrasos graves",
};

/** El archivo del aval se sube al editar (ya existe el inquilino, que da la carpeta en Storage). */
export const camposInquilino = (conArchivo: boolean): Campo[] => [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "off" },
  { nombre: "telefono", etiqueta: "Teléfono / WhatsApp", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "email", etiqueta: "Correo", tipo: "email", inputMode: "email", mitad: true },
  { nombre: "aval_texto", etiqueta: "Aval / póliza jurídica", tipo: "textarea", ayuda: "Nombre del aval, número de póliza, notas…" },
  ...(conArchivo
    ? [{ nombre: "aval_archivo", etiqueta: "Archivo del aval (PDF o imagen, máx. 10 MB)", tipo: "file", accept: "application/pdf,image/*" } satisfies Campo]
    : []),
  // Evaluación del inquilino (solo la ve el equipo de Anzu; el propietario no)
  { nombre: "ingreso_mensual_declarado", etiqueta: "Ingreso mensual declarado (MXN)", tipo: "text", inputMode: "decimal", mitad: true },
  { nombre: "empleador", etiqueta: "Empleador", tipo: "text", mitad: true },
  { nombre: "antiguedad_meses", etiqueta: "Antigüedad laboral (meses)", tipo: "number", paso: "1", min: "0", max: "1200", inputMode: "numeric", mitad: true },
  { nombre: "buro_resultado", etiqueta: "Resultado de buró", tipo: "select", mitad: true,
    opciones: Object.entries(ETIQUETA_BURO).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
  { nombre: "ingreso_verificado", etiqueta: "Ingreso verificado con documentos", tipo: "checkbox" },
  { nombre: "ref1_nombre", etiqueta: "Referencia 1 · nombre", tipo: "text", mitad: true },
  { nombre: "ref1_telefono", etiqueta: "Referencia 1 · teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "ref1_relacion", etiqueta: "Referencia 1 · relación", tipo: "text", ayuda: "Familiar, laboral, arrendador anterior…" },
  { nombre: "ref2_nombre", etiqueta: "Referencia 2 · nombre", tipo: "text", mitad: true },
  { nombre: "ref2_telefono", etiqueta: "Referencia 2 · teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "ref2_relacion", etiqueta: "Referencia 2 · relación", tipo: "text" },
];

type Referencia = { nombre?: string | null; telefono?: string | null; relacion?: string | null };

/** Fila de la base → valores del formulario (aplana las 2 primeras referencias a ref1_* / ref2_*). */
export function valoresInquilino(fila: Record<string, unknown>): Record<string, string> {
  const base = valoresDeFila(fila, CLAVES_INQUILINO);
  const refs = (Array.isArray(fila.referencias) ? fila.referencias : []) as Referencia[];
  ([1, 2] as const).forEach((n) => {
    const r = refs[n - 1];
    base[`ref${n}_nombre`] = r?.nombre ?? "";
    base[`ref${n}_telefono`] = r?.telefono ?? "";
    base[`ref${n}_relacion`] = r?.relacion ?? "";
  });
  return base;
}
