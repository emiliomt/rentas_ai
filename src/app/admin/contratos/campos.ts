import type { Campo, Opcion } from "@/components/crud/tipos";

export const CLAVES_CONTRATO = [
  "unidad_id", "inquilino_id", "renta_mensual", "deposito", "dia_pago", "fecha_inicio", "fecha_fin", "estado",
  "garantia_pago", "garantia_pct", "garantia_tope_meses",
];

export const ESTADOS_CONTRATO = [
  { valor: "borrador", etiqueta: "Borrador" },
  { valor: "activo", etiqueta: "Activo" },
  { valor: "terminado", etiqueta: "Terminado" },
  { valor: "cancelado", etiqueta: "Cancelado" },
];

export const TONO_CONTRATO: Record<string, "gris" | "verde" | "azul" | "rojo"> = {
  borrador: "azul", activo: "verde", terminado: "gris", cancelado: "rojo",
};

export function camposContrato(o: { unidades: Opcion[]; inquilinos: Opcion[]; edicion: boolean }): Campo[] {
  return [
    { nombre: "unidad_id", etiqueta: "Unidad", tipo: "select", requerido: true, opciones: o.unidades, soloLectura: o.edicion,
      ayuda: o.edicion ? "La unidad no se cambia: crea un contrato nuevo si el inquilino se muda." : undefined },
    { nombre: "inquilino_id", etiqueta: "Inquilino", tipo: "select", requerido: true, opciones: o.inquilinos },
    { nombre: "renta_mensual", etiqueta: "Renta mensual (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
    { nombre: "deposito", etiqueta: "Depósito (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
    { nombre: "dia_pago", etiqueta: "Día de pago (1–28)", tipo: "number", paso: "1", min: "1", max: "28", inputMode: "numeric", requerido: true, mitad: true },
    { nombre: "estado", etiqueta: "Estado", tipo: "select", requerido: true, opciones: ESTADOS_CONTRATO, mitad: true,
      ayuda: "Al activarlo, la unidad pasa a «Rentada»." },
    { nombre: "fecha_inicio", etiqueta: "Inicio", tipo: "date", requerido: true, mitad: true },
    { nombre: "fecha_fin", etiqueta: "Fin", tipo: "date", requerido: true, mitad: true },
    { nombre: "archivo_pdf", etiqueta: "Contrato firmado (PDF, máx. 10 MB)", tipo: "file", accept: "application/pdf" },
    { nombre: "garantia_pago", etiqueta: "Incluye garantía de pago", tipo: "checkbox" },
    { nombre: "garantia_pct", etiqueta: "Garantía: % de la renta", tipo: "number", paso: "0.01", min: "0", max: "100", inputMode: "decimal", mitad: true },
    { nombre: "garantia_tope_meses", etiqueta: "Garantía: tope en meses", tipo: "number", paso: "1", min: "1", inputMode: "numeric", mitad: true },
  ];
}
