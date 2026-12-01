import type { Campo, Opcion } from "@/components/crud/tipos";

export const CLAVES_INCIDENCIA = ["unidad_id", "descripcion", "prioridad", "estado"];
export const MAX_FOTOS_POR_ENVIO = 5;
export const MAX_FOTOS_TOTAL = 10;

export const ETIQUETA_PRIORIDAD: Record<string, string> = { baja: "Baja", media: "Media", alta: "Alta", urgente: "Urgente" };
export const TONO_PRIORIDAD: Record<string, "gris" | "azul" | "ambar" | "rojo"> = { baja: "gris", media: "azul", alta: "ambar", urgente: "rojo" };
export const ORDEN_PRIORIDAD: Record<string, number> = { urgente: 0, alta: 1, media: 2, baja: 3 };
export const ETIQUETA_ESTADO_INC: Record<string, string> = { abierta: "Abierta", en_proceso: "En proceso", resuelta: "Resuelta", cerrada: "Cerrada" };
export const TONO_ESTADO_INC: Record<string, "rojo" | "ambar" | "verde" | "gris"> = { abierta: "rojo", en_proceso: "ambar", resuelta: "verde", cerrada: "gris" };

const opciones = (m: Record<string, string>): Opcion[] => Object.entries(m).map(([valor, etiqueta]) => ({ valor, etiqueta }));

export function camposIncidencia(o: { unidades: Opcion[]; edicion: boolean }): Campo[] {
  return [
    { nombre: "unidad_id", etiqueta: "Unidad", tipo: "select", requerido: true, opciones: o.unidades, soloLectura: o.edicion },
    { nombre: "descripcion", etiqueta: "Descripción", tipo: "textarea", requerido: true, ayuda: "Qué pasa, dónde y desde cuándo." },
    { nombre: "prioridad", etiqueta: "Prioridad", tipo: "select", requerido: true, opciones: opciones(ETIQUETA_PRIORIDAD), mitad: true },
    ...(o.edicion ? [{ nombre: "estado", etiqueta: "Estado", tipo: "select", requerido: true, opciones: opciones(ETIQUETA_ESTADO_INC), mitad: true } satisfies Campo] : []),
    { nombre: "fotos", etiqueta: `${o.edicion ? "Agregar fotos" : "Fotos"} (máx. ${MAX_FOTOS_POR_ENVIO} por envío, 10 MB c/u)`, tipo: "file", accept: "image/*", multiple: true },
  ];
}
