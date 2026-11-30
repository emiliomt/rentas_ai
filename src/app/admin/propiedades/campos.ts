import type { Campo, Opcion } from "@/components/crud/tipos";

export const CLAVES_PROPIEDAD = ["nombre", "direccion", "ciudad", "propietario_id"];

export const camposPropiedad = (propietarios: Opcion[]): Campo[] => [
  { nombre: "nombre", etiqueta: "Nombre / proyecto", tipo: "text", requerido: true, ayuda: "Por ejemplo: Colotlán, Torre MTY." },
  { nombre: "direccion", etiqueta: "Dirección", tipo: "text", requerido: true, autoComplete: "street-address" },
  { nombre: "ciudad", etiqueta: "Ciudad", tipo: "text", requerido: true, mitad: true },
  { nombre: "propietario_id", etiqueta: "Propietario", tipo: "select", requerido: true, opciones: propietarios, mitad: true },
];
