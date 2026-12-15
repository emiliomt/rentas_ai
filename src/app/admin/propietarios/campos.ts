import type { Campo } from "@/components/crud/tipos";
import { ETIQUETA_TIPO_COMISION, TIPOS_COMISION } from "@/domain/comision";

export const CLAVES_PROPIETARIO = ["nombre", "email", "telefono", "rfc", "clabe", "tipo_comision", "comision_valor", "comision_tope", "comision_colocacion"];

export const camposPropietario: Campo[] = [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "name" },
  { nombre: "email", etiqueta: "Correo", tipo: "email", requerido: true, inputMode: "email", mitad: true },
  { nombre: "telefono", etiqueta: "Teléfono", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "rfc", etiqueta: "RFC (opcional)", tipo: "text", mitad: true },
  { nombre: "clabe", etiqueta: "CLABE para dispersión", tipo: "text", inputMode: "numeric", mitad: true, ayuda: "18 dígitos; se valida el dígito verificador." },
  { nombre: "tipo_comision", etiqueta: "Modelo de comisión", tipo: "select", requerido: true,
    opciones: TIPOS_COMISION.map((valor) => ({ valor, etiqueta: ETIQUETA_TIPO_COMISION[valor] })),
    ayuda: "Las liquidaciones usan este modelo. Porcentaje: % de la renta cobrada · Con tope: igual, sin pasar del tope · Fija: una cuota por liquidación con cobros." },
  { nombre: "comision_valor", etiqueta: "Valor (% o MXN si es fija)", tipo: "text", requerido: true, inputMode: "decimal", mitad: true,
    ayuda: "Porcentaje (0–100) o, en «cuota fija», el monto en MXN." },
  { nombre: "comision_tope", etiqueta: "Tope por liquidación (MXN)", tipo: "text", inputMode: "decimal", mitad: true,
    ayuda: "Solo para «porcentaje con tope»." },
  { nombre: "comision_colocacion", etiqueta: "Comisión de colocación (MXN)", tipo: "text", inputMode: "decimal",
    ayuda: "Por ahora solo se guarda y se muestra: no se cobra automáticamente en las liquidaciones." },
];
