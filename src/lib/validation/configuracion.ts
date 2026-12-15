import { z } from "zod";
import { dinero, entero, porcentaje, textoOpcional } from "./comunes";

export const configuracionSchema = z.object({
  dias_gracia: entero(0, 60, "Entre 0 y 60 días"),
  dias_aviso_previo: entero(0, 30, "Entre 0 y 30 días"),
  comision_default_pct: porcentaje,
  umbral_aprobacion_gasto: dinero(0, "No puede ser negativo"),
  dia_liquidacion: entero(1, 28, "Entre 1 y 28"),
  datos_pago: textoOpcional(500),
});
