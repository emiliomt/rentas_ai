import type { Campo } from "@/components/crud/tipos";

export const CLAVES_PROPIETARIO = ["nombre", "email", "telefono", "rfc", "clabe", "comision_pct"];

export const camposPropietario: Campo[] = [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "name" },
  { nombre: "email", etiqueta: "Correo", tipo: "email", requerido: true, inputMode: "email", mitad: true },
  { nombre: "telefono", etiqueta: "Teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "rfc", etiqueta: "RFC (opcional)", tipo: "text", mitad: true },
  { nombre: "clabe", etiqueta: "CLABE para dispersión", tipo: "text", inputMode: "numeric", mitad: true, ayuda: "18 dígitos; se valida el dígito verificador." },
  { nombre: "comision_pct", etiqueta: "Comisión (%)", tipo: "number", paso: "0.01", min: "0", max: "100", requerido: true, inputMode: "decimal", mitad: true,
    ayuda: "Porcentaje de la renta cobrada." },
];
