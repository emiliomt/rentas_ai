import { z } from "zod";
import { checkbox, dinero, dineroOpcional, emailOpcional, entero, fechaIso, guid, telefonoOpcional, texto, textoOpcional } from "./comunes";
import { armarReferencias, formaEvaluacion, refinarEvaluacion } from "./entidades";

/** Alta rápida de un aplicante (contacto + renta que se le propone). */
export const aplicanteNuevoSchema = z.object({
  nombre: texto(150, "Ingresa el nombre"),
  telefono: telefonoOpcional,
  email: emailOpcional,
  renta_propuesta: dineroOpcional("La renta no puede ser negativa"),
});

/** Datos del aplicante: contacto + datos de evaluación. Sin edad, estado civil, hijos ni nacionalidad (a propósito). */
export const aplicanteDatosSchema = z
  .object({
    nombre: texto(150, "Ingresa el nombre"),
    telefono: telefonoOpcional,
    email: emailOpcional,
    renta_propuesta: dineroOpcional("La renta no puede ser negativa"),
    notas: textoOpcional(2000),
    ...formaEvaluacion,
  })
  .superRefine(refinarEvaluacion)
  .transform(armarReferencias);

export const decisionSchema = z.object({ motivo: textoOpcional(500) });

export const conversionSchema = z
  .object({
    renta_mensual: dinero(0.01, "La renta debe ser mayor a 0"),
    deposito: dinero(0, "El depósito no puede ser negativo"),
    dia_pago: entero(1, 28, "El día de pago debe estar entre 1 y 28"),
    fecha_inicio: fechaIso,
    fecha_fin: fechaIso,
  })
  .superRefine((d, ctx) => {
    if (d.fecha_fin <= d.fecha_inicio) ctx.addIssue({ code: "custom", path: ["fecha_fin"], message: "Debe ser posterior al inicio" });
  });

export const unidadGuid = guid("Unidad no válida");
export { checkbox };
