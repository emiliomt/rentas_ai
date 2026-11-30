"use server";

import { getSesion } from "@/lib/auth";
import type { EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { passwordSchema } from "@/lib/validation/password";

export async function cambiarPassword(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  if (!(await getSesion())) return { ok: false, mensaje: "Tu sesión expiró. Inicia sesión de nuevo." };
  const parsed = passwordSchema.safeParse({ password: fd.get("password"), confirmar: fd.get("confirmar") });
  if (!parsed.success) {
    const errores: Record<string, string> = {};
    for (const i of parsed.error.issues) errores[String(i.path[0])] ??= i.message;
    return { ok: false, mensaje: "Revisa los campos marcados.", errores }; // nunca devolvemos las contraseñas
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    console.error("[cuenta]", error.message);
    return { ok: false, mensaje: "No se pudo cambiar la contraseña. Intenta de nuevo o elige otra." };
  }
  return { ok: true, mensaje: "Contraseña actualizada." };
}
