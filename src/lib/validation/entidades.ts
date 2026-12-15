import { z } from "zod";
import {
  checkbox, clabeOpcional, dinero, dineroOpcional, emailOpcional, entero, enteroOpcional, fechaIso, guid, porcentaje, rfcOpcional,
  telefonoOpcional, texto, textoOpcional, vacioAUndefined,
} from "./comunes";

/** Modelo comercial (Fase 6): `comision_valor` es un % (0–100) salvo en «fija», donde es un monto en MXN. */
export const propietarioSchema = z
  .object({
    nombre: texto(200, "Ingresa el nombre"),
    email: z.string({ error: "Ingresa el correo" }).trim().min(1, "Ingresa el correo").toLowerCase().pipe(z.email("Correo inválido")),
    telefono: telefonoOpcional,
    rfc: rfcOpcional,
    clabe: clabeOpcional,
    tipo_comision: z.preprocess(vacioAUndefined, z.enum(["porcentaje", "porcentaje_con_tope", "fija"], { error: "Selecciona el tipo de comisión" }).default("porcentaje")),
    comision_valor: dinero(0, "No puede ser negativo"),
    comision_tope: dineroOpcional("El tope no puede ser negativo"),
    comision_colocacion: dineroOpcional("La comisión de colocación no puede ser negativa"),
  })
  .superRefine((d, ctx) => {
    if (d.tipo_comision !== "fija" && d.comision_valor > 100) {
      ctx.addIssue({ code: "custom", path: ["comision_valor"], message: "Un porcentaje no puede pasar de 100" });
    }
    if (d.tipo_comision === "porcentaje_con_tope" && !(d.comision_tope != null && d.comision_tope > 0)) {
      ctx.addIssue({ code: "custom", path: ["comision_tope"], message: "Indica el tope en MXN (mayor a 0)" });
    }
  })
  .transform((d) => ({
    ...d,
    comision_tope: d.tipo_comision === "porcentaje_con_tope" ? d.comision_tope : null,
    comision_colocacion: d.comision_colocacion ?? 0,
  }));

export const propiedadSchema = z.object({
  nombre: texto(200, "Ingresa el nombre"),
  direccion: texto(300, "Ingresa la dirección"),
  ciudad: texto(120, "Ingresa la ciudad"),
  propietario_id: guid("Selecciona el propietario"),
});

/** 'rentada' no se captura a mano: la fija el contrato activo (trigger en la base). */
export const unidadSchema = z.object({
  propiedad_id: guid("Selecciona la propiedad"),
  identificador: texto(60, "Ingresa el identificador (p. ej. Depto 101)"),
  estado: z.enum(["vacia", "en_colocacion", "mantenimiento"], { error: "Selecciona el estado" }).optional(),
});

export const BURO_RESULTADOS = ["sin_historial", "sin_atrasos", "atrasos_leves", "atrasos_graves"] as const;

/** Datos de evaluación (los mismos para inquilinos y aplicantes). Nunca edad, estado civil, hijos ni nacionalidad. */
export const formaEvaluacion = {
  ingreso_mensual_declarado: dineroOpcional("El ingreso no puede ser negativo"),
  ingreso_verificado: checkbox,
  empleador: textoOpcional(200),
  antiguedad_meses: enteroOpcional(0, 1200, "Entre 0 y 1,200 meses"),
  buro_resultado: z
    .preprocess(vacioAUndefined, z.enum(BURO_RESULTADOS, { error: "Resultado de buró no válido" }).optional())
    .transform((v) => v ?? null),
  ref1_nombre: textoOpcional(120), ref1_telefono: telefonoOpcional, ref1_relacion: textoOpcional(60),
  ref2_nombre: textoOpcional(120), ref2_telefono: telefonoOpcional, ref2_relacion: textoOpcional(60),
};

type DatosEvaluacion = {
  ingreso_mensual_declarado: number | null | undefined; ingreso_verificado: boolean;
  ref1_nombre?: string | null; ref1_telefono?: string | null; ref1_relacion?: string | null;
  ref2_nombre?: string | null; ref2_telefono?: string | null; ref2_relacion?: string | null;
};

export function refinarEvaluacion(d: DatosEvaluacion, ctx: z.RefinementCtx) {
  if (d.ingreso_verificado && d.ingreso_mensual_declarado == null) {
    ctx.addIssue({ code: "custom", path: ["ingreso_mensual_declarado"], message: "Para marcar el ingreso como verificado, captura el ingreso" });
  }
  for (const n of [1, 2] as const) {
    const nombre = d[`ref${n}_nombre`], tel = d[`ref${n}_telefono`], rel = d[`ref${n}_relacion`];
    if (nombre || tel || rel) {
      if (!nombre) ctx.addIssue({ code: "custom", path: [`ref${n}_nombre`], message: "Falta el nombre de la referencia" });
      if (!tel) ctx.addIssue({ code: "custom", path: [`ref${n}_telefono`], message: "Falta el teléfono de la referencia" });
    }
  }
}

/** ref1_* / ref2_* planos → arreglo `referencias` listo para la columna jsonb (sin los campos planos). */
export function armarReferencias<T extends Record<string, unknown>>(d: T) {
  const { ref1_nombre, ref1_telefono, ref1_relacion, ref2_nombre, ref2_telefono, ref2_relacion, ...resto } = d as T & Record<string, string | null | undefined>;
  return {
    ...(resto as Omit<T, "ref1_nombre" | "ref1_telefono" | "ref1_relacion" | "ref2_nombre" | "ref2_telefono" | "ref2_relacion">),
    referencias: [
      { nombre: ref1_nombre, telefono: ref1_telefono, relacion: ref1_relacion },
      { nombre: ref2_nombre, telefono: ref2_telefono, relacion: ref2_relacion },
    ].filter((r) => r.nombre),
  };
}

/**
 * Inquilino con datos para evaluarlo (ingreso, empleo, buró, referencias). El formulario captura 2 referencias como
 * campos planos (ref1_*, ref2_*); el esquema devuelve `referencias` como arreglo listo para la columna jsonb.
 */
export const inquilinoSchema = z
  .object({
    nombre: texto(200, "Ingresa el nombre"),
    telefono: telefonoOpcional,
    email: emailOpcional,
    aval_texto: textoOpcional(2000),
    ...formaEvaluacion,
  })
  .superRefine(refinarEvaluacion)
  .transform(armarReferencias);

const contratoBase = z.object({
  unidad_id: guid("Selecciona la unidad"),
  inquilino_id: guid("Selecciona el inquilino"),
  renta_mensual: dinero(0.01, "La renta debe ser mayor a 0"),
  deposito: dinero(0, "El depósito no puede ser negativo"),
  dia_pago: entero(1, 28, "El día de pago debe estar entre 1 y 28"),
  fecha_inicio: fechaIso,
  fecha_fin: fechaIso,
  estado: z.enum(["borrador", "activo", "terminado", "cancelado"], { error: "Selecciona el estado" }),
  // Garantía de pago: solo captura y visualización; sin lógica de pago de garantía.
  tiene_garantia: checkbox,
  proveedor_garantia: textoOpcional(150),
  poliza_numero: textoOpcional(80),
  poliza_vigencia: z.preprocess(vacioAUndefined, fechaIso.optional()).transform((v) => v ?? null),
  garantia_pct: z.preprocess((v) => (v === "" ? undefined : v), porcentaje.optional()),
  garantia_tope_meses: z.preprocess((v) => (v === "" ? undefined : v), entero(1, 60, "Entre 1 y 60 meses").optional()),
});

type DatosContrato = z.infer<typeof contratoBase>;

function validarContrato(d: Omit<DatosContrato, "unidad_id" | "inquilino_id"> & Partial<DatosContrato>, ctx: z.RefinementCtx) {
  if (d.fecha_fin <= d.fecha_inicio) {
    ctx.addIssue({ code: "custom", path: ["fecha_fin"], message: "La fecha de fin debe ser posterior al inicio" });
  }
  if (d.tiene_garantia) {
    if (d.garantia_pct == null) ctx.addIssue({ code: "custom", path: ["garantia_pct"], message: "Indica el % de garantía" });
    if (d.garantia_tope_meses == null) ctx.addIssue({ code: "custom", path: ["garantia_tope_meses"], message: "Indica el tope en meses" });
  }
}

const normalizarGarantia = <T extends { tiene_garantia: boolean; garantia_pct?: number; garantia_tope_meses?: number; proveedor_garantia: string | null; poliza_numero: string | null; poliza_vigencia: string | null }>(d: T) => ({
  ...d,
  garantia_pct: d.tiene_garantia ? (d.garantia_pct ?? null) : null,
  garantia_tope_meses: d.tiene_garantia ? (d.garantia_tope_meses ?? null) : null,
  proveedor_garantia: d.tiene_garantia ? d.proveedor_garantia : null,
  poliza_numero: d.tiene_garantia ? d.poliza_numero : null,
  poliza_vigencia: d.tiene_garantia ? d.poliza_vigencia : null,
});

export const contratoCrearSchema = contratoBase.superRefine(validarContrato).transform(normalizarGarantia);
/** La unidad no se cambia al editar: la ruta del PDF en Storage depende de ella. */
export const contratoEditarSchema = contratoBase.omit({ unidad_id: true }).superRefine(validarContrato).transform(normalizarGarantia);
