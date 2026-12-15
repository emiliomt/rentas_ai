import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Enlaces firmados (sin estado) al estado de cuenta en PDF: `<liquidacionId>.<expira>.<firma>`.
 * La firma es HMAC-SHA256 con LINK_SIGNING_SECRET; el enlace caduca (30 días por defecto) y solo sirve para liquidaciones
 * pagadas. No sirve para nada más: la firma incluye un contexto fijo ("estado-cuenta").
 */
export const VIGENCIA_ENLACE_DIAS = 30;

const firmar = (secreto: string, id: string, exp: number) =>
  createHmac("sha256", secreto).update(`estado-cuenta:${id}.${exp}`).digest("base64url");

export function secretoEnlaces(env: Record<string, string | undefined> = process.env): string | null {
  const s = env.LINK_SIGNING_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

export function crearEnlaceEstadoCuenta(secreto: string, liquidacionId: string, ahoraMs = Date.now(), dias = VIGENCIA_ENLACE_DIAS): string {
  const exp = Math.floor(ahoraMs / 1000) + dias * 86_400;
  return `${liquidacionId}.${exp}.${firmar(secreto, liquidacionId, exp)}`;
}

/** Devuelve el id de la liquidación si el token es auténtico y no venció; si no, null (sin distinguir el motivo). */
export function verificarEnlaceEstadoCuenta(secreto: string, token: string, ahoraMs = Date.now()): string | null {
  const m = /^([0-9a-f-]{36})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const [, id, expTxt, firma] = m as unknown as [string, string, string, string];
  const exp = Number(expTxt);
  const esperada = Buffer.from(firmar(secreto, id, exp));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
  return exp * 1000 >= ahoraMs ? id : null;
}
