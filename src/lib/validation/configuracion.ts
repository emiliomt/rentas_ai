import { z } from "zod";
import { checkbox, dinero, entero, porcentaje, textoOpcional } from "./comunes";

export const configuracionSchema = z.object({
  dias_gracia: entero(0, 60, "Entre 0 y 60 días"),
  dias_aviso_previo: entero(0, 30, "Entre 0 y 30 días"),
  comision_default_pct: porcentaje,
  umbral_aprobacion_gasto: dinero(0, "No puede ser negativo"),
  dia_liquidacion: entero(1, 28, "Entre 1 y 28"),
  datos_pago: textoOpcional(500),
  // Reglas de colocación (0 = la regla no se exige)
  colocacion_ingreso_multiplo: z.preprocess((v) => (typeof v === "string" ? v.replace(/[,\s]/g, "") : v), z.coerce.number({ error: "Número inválido" }).min(0, "Entre 0 y 20").max(20, "Entre 0 y 20")),
  colocacion_buro_sin_graves: checkbox,
  colocacion_min_referencias: entero(0, 10, "Entre 0 y 10"),
  colocacion_antiguedad_min_meses: entero(0, 600, "Entre 0 y 600 meses"),
});
