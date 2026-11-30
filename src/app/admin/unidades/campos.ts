import type { Campo, Opcion } from "@/components/crud/tipos";

export const CLAVES_UNIDAD = ["propiedad_id", "identificador", "estado"];

export const ETIQUETA_ESTADO_UNIDAD: Record<string, string> = { rentada: "Rentada", vacia: "Vacía", mantenimiento: "Mantenimiento" };
export const TONO_ESTADO_UNIDAD: Record<string, "verde" | "gris" | "ambar"> = { rentada: "verde", vacia: "gris", mantenimiento: "ambar" };

export const camposUnidad = (propiedades: Opcion[], rentada: boolean): Campo[] => [
  { nombre: "propiedad_id", etiqueta: "Propiedad", tipo: "select", requerido: true, opciones: propiedades },
  { nombre: "identificador", etiqueta: "Identificador", tipo: "text", requerido: true, mitad: true, ayuda: "Depto o casa: «Depto 101», «Casa 2»…" },
  rentada
    ? { nombre: "estado", etiqueta: "Estado", tipo: "select", mitad: true, soloLectura: true,
        opciones: [{ valor: "rentada", etiqueta: "Rentada (contrato activo)" }], ayuda: "Lo define el contrato activo." }
    : { nombre: "estado", etiqueta: "Estado", tipo: "select", mitad: true, requerido: true,
        opciones: [{ valor: "vacia", etiqueta: "Vacía" }, { valor: "mantenimiento", etiqueta: "En mantenimiento" }],
        ayuda: "«Rentada» se asigna sola al activar un contrato." },
];
