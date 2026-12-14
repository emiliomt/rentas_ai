import type { Campo } from "@/components/crud/tipos";
import type { EstadoCargo } from "@/domain/cobranza";

export const ETIQUETA_CARGO: Record<EstadoCargo, string> = { pendiente: "Pendiente", pagado: "Pagado", parcial: "Parcial", vencido: "Vencido" };
export const TONO_CARGO: Record<EstadoCargo, "gris" | "verde" | "ambar" | "rojo"> = { pendiente: "gris", pagado: "verde", parcial: "ambar", vencido: "rojo" };
export const ETIQUETA_METODO: Record<string, string> = { spei: "SPEI", efectivo: "Efectivo", deposito: "Depósito", otro: "Otro" };

export const camposPago = (hoy: string): Campo[] => [
  { nombre: "monto", etiqueta: "Monto (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true, ayuda: "Por defecto, el saldo pendiente." },
  { nombre: "fecha", etiqueta: "Fecha del pago", tipo: "date", requerido: true, mitad: true, max: hoy },
  { nombre: "metodo", etiqueta: "Método", tipo: "select", requerido: true,
    opciones: Object.entries(ETIQUETA_METODO).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
  { nombre: "comprobante", etiqueta: "Comprobante (foto o PDF, máx. 10 MB)", tipo: "file", accept: "image/*,application/pdf" },
];

export const camposComprobante = (hoy: string): Campo[] => [
  { nombre: "monto", etiqueta: "Monto (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
  { nombre: "fecha", etiqueta: "Fecha del pago", tipo: "date", requerido: true, mitad: true, max: hoy },
  { nombre: "metodo", etiqueta: "Método", tipo: "select", requerido: true,
    opciones: Object.entries(ETIQUETA_METODO).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
  { nombre: "comprobante", etiqueta: "Comprobante (foto o PDF, máx. 10 MB)", tipo: "file", accept: "image/*,application/pdf", requerido: true },
  { nombre: "nota", etiqueta: "Nota (opcional)", tipo: "textarea" },
];
