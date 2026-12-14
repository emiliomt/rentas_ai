import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { digitoVerificadorClabe } from "@/lib/clabe";
import { ErrorWebhook, type EventoPago, type MetodoPago, type Movimiento, type PaymentProvider } from "./proveedor";

/** CLABE de pruebas: banco 999 (no existe), plaza 003, 11 dígitos derivados de la semilla, dígito verificador correcto. */
export function generarClabeMock(semilla: string, intento = 0): string {
  const h = createHash("sha256").update(`${semilla}:${intento}`).digest();
  let cuenta = "";
  for (let i = 0; cuenta.length < 11; i++) cuenta += String(h[i]! % 10);
  const base = `999003${cuenta}`;
  return `${base}${digitoVerificadorClabe(base)}`;
}

/** Firma del cuerpo: `sha256=<hex>` (HMAC-SHA256 con PAYMENT_WEBHOOK_SECRET). Es la convención del mock; un proveedor real trae la suya. */
export const firmarCuerpo = (secreto: string, cuerpo: string) => `sha256=${createHmac("sha256", secreto).update(cuerpo).digest("hex")}`;

const METODOS: MetodoPago[] = ["spei", "efectivo", "deposito", "otro"];

export class MockPaymentProvider implements PaymentProvider {
  readonly nombre = "mock";
  constructor(private readonly opciones: {
    /** Secreto compartido del webhook; sin él, el endpoint queda deshabilitado (503). */
    secreto?: string;
    /** Busca en la base el evento ya procesado (tabla eventos_pago). */
    buscarEvento?: (referencia: string) => Promise<Movimiento | null>;
  } = {}) {}

  async asignarClabe(contrato: { id: string }) {
    // La unicidad real la garantiza el índice único de la base; assign_clabe() rechaza repetidas y se reintenta con otra semilla.
    return { clabe: generarClabeMock(contrato.id), proveedor: this.nombre };
  }

  async recibirWebhook(encabezados: { get(nombre: string): string | null }, cuerpo: string): Promise<EventoPago> {
    const secreto = this.opciones.secreto?.trim();
    if (!secreto || secreto.length < 16) throw new ErrorWebhook(503, "PAYMENT_WEBHOOK_SECRET no está configurada (mínimo 16 caracteres): el webhook está deshabilitado");
    const firma = encabezados.get("x-anzu-signature") ?? "";
    const a = createHash("sha256").update(firma).digest();
    const b = createHash("sha256").update(firmarCuerpo(secreto, cuerpo)).digest();
    if (!timingSafeEqual(a, b)) throw new ErrorWebhook(401, "Firma no válida");

    let json: unknown;
    try { json = JSON.parse(cuerpo); } catch { throw new ErrorWebhook(400, "El cuerpo no es JSON"); }
    return normalizarEvento(json);
  }

  async consultarMovimiento(referencia: string) {
    return this.opciones.buscarEvento ? this.opciones.buscarEvento(referencia) : null;
  }
}

/** Valida y normaliza el JSON del aviso: { referencia, clabe, monto, fecha?, metodo?, ordenante? }. */
export function normalizarEvento(json: unknown): EventoPago {
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new ErrorWebhook(400, "El aviso debe ser un objeto JSON");
  const o = json as Record<string, unknown>;
  const referencia = typeof o.referencia === "string" ? o.referencia.trim() : "";
  if (!referencia || referencia.length > 120) throw new ErrorWebhook(400, "referencia obligatoria (máx. 120 caracteres)");
  const clabe = typeof o.clabe === "string" ? o.clabe.replace(/\s/g, "") : "";
  if (!/^\d{18}$/.test(clabe)) throw new ErrorWebhook(400, "clabe debe tener 18 dígitos");
  const monto = typeof o.monto === "number" ? o.monto : Number.NaN;
  if (!Number.isFinite(monto) || monto <= 0 || monto > 10_000_000 || Math.abs(monto * 100 - Math.round(monto * 100)) > 1e-6) {
    throw new ErrorWebhook(400, "monto debe ser un número mayor a 0 con máximo dos decimales");
  }
  const metodo = (o.metodo ?? "spei") as MetodoPago;
  if (!METODOS.includes(metodo)) throw new ErrorWebhook(400, "metodo no válido");
  let fecha: string | undefined;
  if (o.fecha != null) {
    if (typeof o.fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.fecha) || Number.isNaN(Date.parse(o.fecha))) throw new ErrorWebhook(400, "fecha debe ser AAAA-MM-DD");
    fecha = o.fecha;
  }
  const { referencia: _r, clabe: _c, monto: _m, fecha: _f, metodo: _t, ...resto } = o;
  void _r; void _c; void _m; void _f; void _t;
  return { referencia, clabe, monto: Math.round(monto * 100) / 100, fecha, metodo, crudo: JSON.stringify(resto).length <= 4000 ? resto : {} };
}
