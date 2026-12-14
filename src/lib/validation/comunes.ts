import { z } from "zod";
import { clabeValida } from "@/lib/clabe";

z.config(z.locales.es()); // mensajes de zod en español

/** "" → undefined (los formularios mandan cadenas vacías). */
export const vacioAUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const aNumero = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.replace(/[$,\s]/g, "");
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isNaN(n) ? v : n;
};

export const texto = (max: number, requerido = "Campo requerido") =>
  z.string({ error: requerido }).trim().min(1, requerido).max(max, `Máximo ${max} caracteres`);

export const textoOpcional = (max: number) =>
  z.preprocess(vacioAUndefined, z.string().trim().max(max, `Máximo ${max} caracteres`).optional()).transform((v) => v ?? null);

export const telefonoOpcional = z
  .preprocess(vacioAUndefined, z.string().trim().regex(/^[+\d\s()-]{7,20}$/, "Teléfono inválido (7 a 20 dígitos)").optional())
  .transform((v) => v ?? null);

export const emailOpcional = z
  .preprocess(vacioAUndefined, z.string().trim().toLowerCase().pipe(z.email("Correo inválido")).optional())
  .transform((v) => v ?? null);

export const guid = (msg = "Selecciona una opción") => z.guid(msg);
export const fechaIso = z.iso.date("Fecha inválida");

/** Monto en MXN con máximo 2 decimales. Acepta "12,500.50" y "$12500". */
export const dinero = (min: number, msgMin: string) =>
  z.preprocess(
    aNumero,
    z
      .number({ error: "Ingresa un monto válido" })
      .min(min, msgMin)
      .max(999_999_999.99, "Monto demasiado grande")
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Máximo 2 decimales"),
  );

export const porcentaje = z.preprocess(
  aNumero,
  z
    .number({ error: "Ingresa un porcentaje válido" })
    .min(0, "Mínimo 0 %")
    .max(100, "Máximo 100 %")
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Máximo 2 decimales"),
);

export const entero = (min: number, max: number, msg: string) =>
  z.preprocess(aNumero, z.number({ error: msg }).int(msg).min(min, msg).max(max, msg));

/** Monto opcional (≥ 0): "" → null. */
export const dineroOpcional = (msg = "El monto no puede ser negativo") =>
  z.preprocess(vacioAUndefined, dinero(0, msg).optional()).transform((v) => v ?? null);

/** Entero opcional en un rango: "" → null. */
export const enteroOpcional = (min: number, max: number, msg: string) =>
  z.preprocess(vacioAUndefined, entero(min, max, msg).optional()).transform((v) => v ?? null);

export const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const rfcOpcional = z
  .preprocess(
    (v) => vacioAUndefined(typeof v === "string" ? v.trim().toUpperCase() : v),
    z.string().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, "RFC inválido (12 o 13 caracteres)").optional(),
  )
  .transform((v) => v ?? null);

export const clabeOpcional = z
  .preprocess(
    (v) => vacioAUndefined(typeof v === "string" ? v.replace(/[\s-]/g, "") : v),
    z
      .string()
      .regex(/^\d{18}$/, "La CLABE debe tener 18 dígitos")
      .refine(clabeValida, "Dígito verificador de la CLABE inválido")
      .optional(),
  )
  .transform((v) => v ?? null);
