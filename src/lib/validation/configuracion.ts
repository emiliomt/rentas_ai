import { z } from "zod";
import { entero, porcentaje, textoOpcional } from "./comunes";

export const configuracionSchema = z.object({
  dias_gracia: entero(0, 60, "Entre 0 y 60 días"),
  dias_aviso_previo: entero(0, 30, "Entre 0 y 30 días"),
  comision_default_pct: porcentaje,
  datos_pago: textoOpcional(500),
});
