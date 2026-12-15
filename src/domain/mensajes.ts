import { capitalizar, formatPeriodo } from "@/lib/dates";
import { formatMXN } from "@/lib/money";

/**
 * Plantilla al propietario cuando se le deposita su liquidación. Solo se arma el texto: no se envía.
 * (Fase 4: se encola en outbound_messages; hoy el administrador lo copia.)
 */
export function mensajeDeposito(o: { monto: number | string; periodo: string; enlace: string }): string {
  return `Te depositamos ${formatMXN(o.monto)} de ${capitalizar(formatPeriodo(o.periodo))}. Tu estado de cuenta: ${o.enlace}`;
}

/** Texto para pedirle al propietario que apruebe un gasto (el administrador lo copia y lo manda por su canal). */
export function mensajeAprobacion(o: { propietario: string; concepto: string; monto: number | string; propiedad: string; unidad: string; enlace: string }): string {
  return `Hola ${o.propietario.split(" ")[0]}, en ${o.propiedad} · ${o.unidad} hay un gasto de ${formatMXN(o.monto)} (${o.concepto}) que requiere tu autorización. ` +
    `Puedes aprobarlo o rechazarlo aquí, sin iniciar sesión: ${o.enlace}`;
}
