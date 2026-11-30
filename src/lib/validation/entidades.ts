import { z } from "zod";
import {
  checkbox, clabeOpcional, dinero, emailOpcional, entero, fechaIso, guid, porcentaje, rfcOpcional,
  telefonoOpcional, texto, textoOpcional,
} from "./comunes";

export const propietarioSchema = z.object({
  nombre: texto(200, "Ingresa el nombre"),
  email: z.string({ error: "Ingresa el correo" }).trim().min(1, "Ingresa el correo").toLowerCase().pipe(z.email("Correo inválido")),
  telefono: telefonoOpcional,
  rfc: rfcOpcional,
  clabe: clabeOpcional,
  comision_pct: porcentaje,
});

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
  estado: z.enum(["vacia", "mantenimiento"], { error: "Selecciona el estado" }).optional(),
});

export const inquilinoSchema = z.object({
  nombre: texto(200, "Ingresa el nombre"),
  telefono: telefonoOpcional,
  email: emailOpcional,
  aval_texto: textoOpcional(2000),
});

const contratoBase = z.object({
  unidad_id: guid("Selecciona la unidad"),
  inquilino_id: guid("Selecciona el inquilino"),
  renta_mensual: dinero(0.01, "La renta debe ser mayor a 0"),
  deposito: dinero(0, "El depósito no puede ser negativo"),
  dia_pago: entero(1, 28, "El día de pago debe estar entre 1 y 28"),
  fecha_inicio: fechaIso,
  fecha_fin: fechaIso,
  estado: z.enum(["borrador", "activo", "terminado", "cancelado"], { error: "Selecciona el estado" }),
  // Garantía de pago: solo captura; sin lógica de negocio todavía.
  garantia_pago: checkbox,
  garantia_pct: z.preprocess((v) => (v === "" ? undefined : v), porcentaje.optional()),
  garantia_tope_meses: z.preprocess((v) => (v === "" ? undefined : v), entero(1, 60, "Entre 1 y 60 meses").optional()),
});

type DatosContrato = z.infer<typeof contratoBase>;

function validarContrato(d: Omit<DatosContrato, "unidad_id" | "inquilino_id"> & Partial<DatosContrato>, ctx: z.RefinementCtx) {
  if (d.fecha_fin <= d.fecha_inicio) {
    ctx.addIssue({ code: "custom", path: ["fecha_fin"], message: "La fecha de fin debe ser posterior al inicio" });
  }
  if (d.garantia_pago) {
    if (d.garantia_pct == null) ctx.addIssue({ code: "custom", path: ["garantia_pct"], message: "Indica el % de garantía" });
    if (d.garantia_tope_meses == null) ctx.addIssue({ code: "custom", path: ["garantia_tope_meses"], message: "Indica el tope en meses" });
  }
}

const normalizarGarantia = <T extends { garantia_pago: boolean; garantia_pct?: number; garantia_tope_meses?: number }>(d: T) => ({
  ...d,
  garantia_pct: d.garantia_pago ? (d.garantia_pct ?? null) : null,
  garantia_tope_meses: d.garantia_pago ? (d.garantia_tope_meses ?? null) : null,
});

export const contratoCrearSchema = contratoBase.superRefine(validarContrato).transform(normalizarGarantia);
/** La unidad no se cambia al editar: la ruta del PDF en Storage depende de ella. */
export const contratoEditarSchema = contratoBase.omit({ unidad_id: true }).superRefine(validarContrato).transform(normalizarGarantia);
