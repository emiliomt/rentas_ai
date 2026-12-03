/**
 * INGESTA DE COMPROBANTES — interfaz preparada para después (NO está conectada a nada todavía).
 *
 * Flujo previsto (p. ej. una foto que llega por WhatsApp):
 *
 *   foto ──► extraer (monto, fecha, referencia) ──► sugerir match con un cargo o un gasto
 *        ──► propuesta «pendiente de revisión» ──► una PERSONA confirma o descarta ──► se registra el pago/gasto
 *
 * Reglas de diseño (para que conectarlo después no obligue a rehacer nada):
 *  1. Nada se registra solo. `procesar()` siempre devuelve una propuesta `pendiente_revision`; únicamente
 *     `confirmar()`, con una decisión humana explícita, crea el pago o el gasto.
 *  2. La extracción y el match son piezas intercambiables (OCR, un modelo de visión, reglas…): se inyectan.
 *  3. Hoy la subida es manual (formularios de Cobranza y Gastos); `IngestaManual` mantiene el contrato sin extraer nada.
 *
 * Al conectarlo: implementar `ExtractorComprobantes` y `ConciliadorComprobantes`, guardar las propuestas
 * (tabla nueva, p. ej. `comprobantes_ingesta`) y mostrar la cola de revisión en el panel de admin.
 */

export type OrigenComprobante = "manual" | "whatsapp";

export type EntradaIngesta = {
  origen: OrigenComprobante;
  archivo: { bytes: Uint8Array; mimeType: string; nombre?: string };
  /** Quién lo envió (p. ej. teléfono de WhatsApp), si se conoce. */
  remitente?: string;
  /** Instante de recepción, ISO 8601. */
  recibidoEn: string;
};

/** Lo que se logró leer de la imagen. `null` = no se pudo leer ese dato. */
export type DatosExtraidos = {
  monto: number | null;
  /** YYYY-MM-DD */
  fecha: string | null;
  /** Clave de rastreo / referencia / folio. */
  referencia: string | null;
  /** 0–1: qué tan seguro está el extractor del conjunto. */
  confianza: number;
};

export type CandidatoMatch = {
  tipo: "cargo" | "gasto";
  id: string;
  /** 0–1: qué tan bien coincide con los datos extraídos. */
  puntaje: number;
  /** Explicación legible para quien revisa («mismo monto y fecha a 1 día»). */
  motivo: string;
};

export type EstadoPropuesta = "pendiente_revision" | "confirmada" | "descartada";

export type PropuestaIngesta = {
  id: string;
  estado: EstadoPropuesta;
  entrada: Omit<EntradaIngesta, "archivo"> & { archivoNombre?: string };
  extraido: DatosExtraidos;
  /** Mejores coincidencias, de mayor a menor puntaje. Puede estar vacío. */
  candidatos: CandidatoMatch[];
};

/** Decisión de la persona que revisa. Sin ella no se registra nada. */
export type DecisionRevision =
  | { accion: "confirmar"; destino: { tipo: "cargo" | "gasto"; id: string }; monto: number; fecha: string; revisadoPor: string }
  | { accion: "descartar"; motivo?: string; revisadoPor: string };

export type ResultadoRevision =
  | { ok: true; estado: Exclude<EstadoPropuesta, "pendiente_revision">; registroId?: string }
  | { ok: false; error: string };

/** Lee monto, fecha y referencia de la imagen (OCR, modelo de visión…). */
export interface ExtractorComprobantes {
  extraer(entrada: EntradaIngesta): Promise<DatosExtraidos>;
}

/** Propone a qué cargo (pago) o gasto corresponde lo extraído. */
export interface ConciliadorComprobantes {
  sugerirMatch(extraido: DatosExtraidos, contexto: { remitente?: string }): Promise<CandidatoMatch[]>;
}

export interface ServicioIngestaComprobantes {
  /** Extrae, concilia y deja una propuesta pendiente de revisión humana. NUNCA registra pagos ni gastos. */
  procesar(entrada: EntradaIngesta): Promise<PropuestaIngesta>;
  /** Aplica la decisión de una persona sobre una propuesta pendiente. */
  revisar(propuestaId: string, decision: DecisionRevision): Promise<ResultadoRevision>;
}

export const SIN_DATOS: DatosExtraidos = { monto: null, fecha: null, referencia: null, confianza: 0 };

/**
 * Implementación de hoy: la subida es manual (formularios de Cobranza y Gastos), así que no extrae ni concilia.
 * Cumple el contrato para poder sustituirla por una real sin tocar a quien la usa.
 */
export class IngestaManual implements ServicioIngestaComprobantes {
  constructor(private readonly nuevoId: () => string = () => crypto.randomUUID()) {}

  async procesar(entrada: EntradaIngesta): Promise<PropuestaIngesta> {
    const { archivo, ...resto } = entrada;
    return { id: this.nuevoId(), estado: "pendiente_revision", entrada: { ...resto, archivoNombre: archivo.nombre }, extraido: { ...SIN_DATOS }, candidatos: [] };
  }

  async revisar(): Promise<ResultadoRevision> {
    return { ok: false, error: "La ingesta automática de comprobantes aún no está conectada: registra el pago o gasto desde Cobranza o Gastos." };
  }
}
