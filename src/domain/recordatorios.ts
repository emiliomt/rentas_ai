/**
 * Recordatorios de cobranza del día. NO se envía nada automáticamente: el sistema arma la lista y el texto
 * de WhatsApp; la persona lo copia o lo abre en WhatsApp y lo manda.
 *
 *  - aviso_previo : vence dentro de exactamente N días (N configurable, 0 = sin aviso previo)
 *  - vence_hoy    : vence hoy
 *  - atrasado     : ya venció y queda saldo; sin insistir a diario: al día 1, 3 y 7, y luego cada 7 días
 */
import { capitalizar, diasEntre, formatFecha, formatPeriodo } from "@/lib/dates";
import { aCentavos, formatMXN } from "@/lib/money";

export type TipoRecordatorio = "aviso_previo" | "vence_hoy" | "atrasado";

export type CargoParaRecordatorio = {
  id: string;
  monto: number | string;
  vence: string;
  periodo: string;
  pagos: { monto: number | string }[];
  propiedad: string;
  unidad: string;
  inquilino: string;
  telefono: string | null;
  /** CLABE única del contrato (rieles de cobro). Si existe, va en el mensaje en lugar de los datos de pago globales. */
  clabe?: string | null;
};

export type Recordatorio = {
  cargoId: string;
  tipo: TipoRecordatorio;
  /** Días de atraso (0 si aún no vence). */
  diasAtraso: number;
  /** Días que faltan para vencer (0 si ya venció). */
  diasParaVencer: number;
  saldo: number; // centavos
  cargo: CargoParaRecordatorio;
};

/** ¿Toca recordar un atraso de `dias` días? Día 1, 3 y 7; después cada 7 días. */
export const tocaRecordarAtraso = (dias: number): boolean => dias === 1 || dias === 3 || (dias >= 7 && dias % 7 === 0);

const ORDEN: Record<TipoRecordatorio, number> = { atrasado: 0, vence_hoy: 1, aviso_previo: 2 };

export function recordatoriosDelDia(cargos: CargoParaRecordatorio[], hoy: string, opciones: { diasAviso: number }): Recordatorio[] {
  const salida: Recordatorio[] = [];
  for (const c of cargos) {
    const saldo = aCentavos(c.monto) - c.pagos.reduce((s, p) => s + aCentavos(p.monto), 0);
    if (saldo <= 0) continue;
    const dias = diasEntre(hoy, c.vence); // >0: faltan; 0: hoy; <0: atraso
    let tipo: TipoRecordatorio | null = null;
    if (dias === 0) tipo = "vence_hoy";
    else if (dias > 0 && opciones.diasAviso > 0 && dias === opciones.diasAviso) tipo = "aviso_previo";
    else if (dias < 0 && tocaRecordarAtraso(-dias)) tipo = "atrasado";
    if (!tipo) continue;
    salida.push({ cargoId: c.id, tipo, diasAtraso: Math.max(0, -dias), diasParaVencer: Math.max(0, dias), saldo, cargo: c });
  }
  return salida.sort((a, b) => ORDEN[a.tipo] - ORDEN[b.tipo] || b.diasAtraso - a.diasAtraso || a.cargo.propiedad.localeCompare(b.cargo.propiedad, "es") || a.cargo.unidad.localeCompare(b.cargo.unidad, "es", { numeric: true }));
}

/** Teléfono → formato de wa.me (código de país sin «+»). Móviles de México: 52 + 10 dígitos. null si no sirve. */
export function telefonoWhatsApp(telefono: string | null | undefined): string | null {
  const d = (telefono ?? "").replace(/\D/g, "");
  if (d.length === 10) return `52${d}`;                         // 81 1234 5678
  if (d.length === 12 && d.startsWith("52")) return d;          // +52 81 1234 5678
  if (d.length === 13 && d.startsWith("521")) return `52${d.slice(3)}`; // formato antiguo +52 1 …
  if (d.length >= 11 && d.length <= 15 && !d.startsWith("52")) return d; // otro país, ya con lada
  return null;
}

const primerNombre = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? nombre;

/** Texto de WhatsApp listo para copiar. Cordial; sin amenazas ni recargos. */
export function mensajeRecordatorio(r: Recordatorio, opciones: { datosPago?: string | null } = {}): string {
  const c = r.cargo;
  const saldo = formatMXN(r.saldo / 100);
  const parcial = r.saldo < aCentavos(c.monto);
  const renta = `la renta de ${formatPeriodo(c.periodo)} de ${c.propiedad} · ${c.unidad}`;
  const vence = formatFecha(c.vence);
  const nombre = primerNombre(c.inquilino);
  // La CLABE del contrato identifica el pago y se concilia sola; los «datos de pago» globales son solo el respaldo.
  const pago = c.clabe
    ? `\n\nPaga por SPEI a tu CLABE personal de renta:\n${c.clabe}\n(Es exclusiva de tu contrato: así identificamos tu pago.)`
    : opciones.datosPago?.trim() ? `\n\nDatos para tu pago:\n${opciones.datosPago.trim()}` : "";
  const cierre = "\n\nSi ya realizaste el pago, por favor envíanos tu comprobante. ¡Gracias!";

  switch (r.tipo) {
    case "aviso_previo":
      return `Hola ${nombre}, te escribimos de Anzu Rentas. Te recordamos que ${renta} ${parcial ? `tiene un saldo de ${saldo}` : `por ${saldo}`} vence el ${vence} (en ${r.diasParaVencer} ${r.diasParaVencer === 1 ? "día" : "días"}).${pago}${cierre}`;
    case "vence_hoy":
      return `Hola ${nombre}, te escribimos de Anzu Rentas. Hoy vence ${renta}${parcial ? `; queda un saldo de ${saldo}` : ` por ${saldo}`}.${pago}${cierre}`;
    case "atrasado":
      return `Hola ${nombre}, te escribimos de Anzu Rentas. Nuestro registro muestra un saldo pendiente de ${saldo} de ${renta}, que venció el ${vence} (${r.diasAtraso} ${r.diasAtraso === 1 ? "día" : "días"} de atraso). ¿Nos confirmas cuándo podrás realizar el pago?${pago}${cierre}`;
  }
}

export const ETIQUETA_TIPO: Record<TipoRecordatorio, string> = {
  atrasado: "Atrasados", vence_hoy: "Vencen hoy", aviso_previo: "Aviso previo",
};

export const tituloTipo = (t: TipoRecordatorio, diasAviso: number) => (t === "aviso_previo" ? `Aviso previo (vencen en ${diasAviso} d)` : ETIQUETA_TIPO[t]);
export { capitalizar };
