import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/** Compara en tiempo constante (se comparan los SHA-256 para igualar longitudes). */
export function tokenValido(cabecera: string | null, secreto: string): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(cabecera ?? "");
  if (!m) return false;
  const a = createHash("sha256").update(m[1]!.trim()).digest();
  const b = createHash("sha256").update(secreto).digest();
  return timingSafeEqual(a, b);
}

/** null = autorizado; si no, la respuesta de rechazo. Sin CRON_SECRET configurada, los crons quedan deshabilitados. */
export function verificarCron(req: Request): NextResponse | null {
  const secreto = process.env.CRON_SECRET?.trim();
  if (!secreto || secreto.length < 16) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET no está configurada (mínimo 16 caracteres): los crons están deshabilitados" }, { status: 503 });
  }
  if (!tokenValido(req.headers.get("authorization"), secreto)) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  }
  return null;
}
