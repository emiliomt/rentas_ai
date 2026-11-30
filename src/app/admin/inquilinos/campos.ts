import type { Campo } from "@/components/crud/tipos";

export const CLAVES_INQUILINO = ["nombre", "telefono", "email", "aval_texto"];

/** El archivo del aval se sube al editar (ya existe el inquilino, que da la carpeta en Storage). */
export const camposInquilino = (conArchivo: boolean): Campo[] => [
  { nombre: "nombre", etiqueta: "Nombre completo", tipo: "text", requerido: true, autoComplete: "off" },
  { nombre: "telefono", etiqueta: "Teléfono / WhatsApp", tipo: "tel", inputMode: "tel", mitad: true },
  { nombre: "email", etiqueta: "Correo", tipo: "email", inputMode: "email", mitad: true },
  { nombre: "aval_texto", etiqueta: "Aval / póliza jurídica", tipo: "textarea", ayuda: "Nombre del aval, número de póliza, notas…" },
  ...(conArchivo
    ? [{ nombre: "aval_archivo", etiqueta: "Archivo del aval (PDF o imagen, máx. 10 MB)", tipo: "file", accept: "application/pdf,image/*" } satisfies Campo]
    : []),
];
