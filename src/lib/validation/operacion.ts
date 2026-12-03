import { z } from "zod";
import { aCentavos, formatMXN } from "@/lib/money";
import { checkbox, dinero, fechaIso, guid, texto, textoOpcional } from "./comunes";

const NO_FUTURA = "La fecha no puede ser futura";

/** Registro de pago: no excede el saldo del cargo y no es futuro. */
export const pagoSchema = (ctx: { saldoCentavos: number; hoy: string }) =>
  z
    .object({
      monto: dinero(0.01, "El monto debe ser mayor a 0"),
      fecha: fechaIso,
      metodo: z.enum(["transferencia", "efectivo", "deposito"], { error: "Selecciona el método" }),
    })
    .superRefine((d, issue) => {
      if (aCentavos(d.monto) > ctx.saldoCentavos) {
        issue.addIssue({ code: "custom", path: ["monto"], message: `Excede el saldo del cargo (${formatMXN(ctx.saldoCentavos / 100)})` });
      }
      if (d.fecha > ctx.hoy) issue.addIssue({ code: "custom", path: ["fecha"], message: NO_FUTURA });
    });

const CATEGORIAS = ["mantenimiento", "predial", "agua", "luz", "legal", "otro"] as const;

const gastoBase = z.object({
  unidad_id: guid("Selecciona la unidad"),
  concepto: texto(200, "Describe el gasto"),
  categoria: z.enum(CATEGORIAS, { error: "Selecciona la categoría" }),
  monto: dinero(0.01, "El monto debe ser mayor a 0"),
  fecha: fechaIso,
  proveedor: textoOpcional(120),
  cobrar_a_propietario: checkbox,
});

const noFutura = (hoy: string) => (d: { fecha: string }, issue: z.RefinementCtx) => {
  if (d.fecha > hoy) issue.addIssue({ code: "custom", path: ["fecha"], message: NO_FUTURA });
};

export const gastoCrearSchema = (hoy: string) => gastoBase.superRefine(noFutura(hoy));
/** La unidad no cambia al editar: de ella depende la ruta (y quién puede leer) del comprobante. */
export const gastoEditarSchema = (hoy: string) => gastoBase.omit({ unidad_id: true }).superRefine(noFutura(hoy));

export const PRIORIDADES = ["baja", "media", "alta", "urgente"] as const;
export const ESTADOS_INCIDENCIA = ["abierta", "en_proceso", "resuelta", "cerrada"] as const;

const incidenciaBase = z.object({
  unidad_id: guid("Selecciona la unidad"),
  descripcion: texto(2000, "Describe la incidencia"),
  prioridad: z.enum(PRIORIDADES, { error: "Selecciona la prioridad" }),
  estado: z.enum(ESTADOS_INCIDENCIA, { error: "Selecciona el estado" }),
});

export const incidenciaCrearSchema = incidenciaBase.omit({ estado: true });
export const incidenciaEditarSchema = incidenciaBase.omit({ unidad_id: true });

/** Ajuste de un cargo ya generado. */
export const cargoSchema = z.object({
  monto: dinero(0.01, "El monto debe ser mayor a 0"),
  vence: fechaIso,
});
