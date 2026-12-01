export type Opcion = { valor: string; etiqueta: string };

export type Campo = {
  nombre: string;
  etiqueta: string;
  tipo: "text" | "email" | "tel" | "number" | "date" | "select" | "textarea" | "checkbox" | "file";
  opciones?: Opcion[];
  requerido?: boolean;
  ayuda?: string;
  paso?: string;
  min?: string;
  max?: string;
  /** Ocupa media columna en ≥sm. */
  mitad?: boolean;
  /** Se muestra pero no se envía (no editable). */
  soloLectura?: boolean;
  accept?: string;
  /** Solo para tipo file: permite elegir varios archivos. */
  multiple?: boolean;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email";
  autoComplete?: string;
};
