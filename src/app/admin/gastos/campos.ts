import type { Campo, Opcion } from "@/components/crud/tipos";

export const CLAVES_GASTO = ["unidad_id", "concepto", "categoria", "monto", "fecha", "proveedor", "cobrar_a_propietario"];

export const CATEGORIAS: Record<string, string> = {
  mantenimiento: "Mantenimiento", predial: "Predial", agua: "Agua", luz: "Luz", legal: "Legal", otro: "Otro",
};

export function camposGasto(o: { unidades: Opcion[]; hoy: string; edicion: boolean }): Campo[] {
  return [
    { nombre: "unidad_id", etiqueta: "Unidad", tipo: "select", requerido: true, opciones: o.unidades, soloLectura: o.edicion,
      ayuda: o.edicion ? "La unidad no se cambia: elimina el gasto y captúralo de nuevo si fue un error." : undefined },
    { nombre: "concepto", etiqueta: "Concepto", tipo: "text", requerido: true, ayuda: "Ej. Reparación de boiler" },
    { nombre: "monto", etiqueta: "Monto (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
    { nombre: "categoria", etiqueta: "Categoría", tipo: "select", requerido: true, mitad: true,
      opciones: Object.entries(CATEGORIAS).map(([valor, etiqueta]) => ({ valor, etiqueta })) },
    { nombre: "fecha", etiqueta: "Fecha", tipo: "date", requerido: true, mitad: true, max: o.hoy },
    { nombre: "proveedor", etiqueta: "Proveedor (opcional)", tipo: "text", mitad: true },
    { nombre: "comprobante", etiqueta: "Comprobante (foto o PDF, máx. 10 MB)", tipo: "file", accept: "image/*,application/pdf" },
    { nombre: "cobrar_a_propietario", etiqueta: "Se cobra al propietario (se descuenta en su liquidación)", tipo: "checkbox" },
  ];
}
