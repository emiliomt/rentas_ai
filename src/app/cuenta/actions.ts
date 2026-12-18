"use server";

import { redirect } from "next/navigation";
import { MARCA_CAMBIO_PASSWORD, RUTA_INICIO } from "@/domain/acceso";
import { getSesion } from "@/lib/auth";
import type { EstadoForm } from "@/lib/crud";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { passwordSchema } from "@/lib/validation/password";

export async function cambiarPassword(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const sesion = await getSesion();
  if (!sesion) return { ok: false, mensaje: "Tu sesión expiró. Inicia sesión de nuevo." };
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

  if (sesion.debeCambiarPassword) {
    // Ya cambió la temporal: se quita la marca (solo el servidor puede, por eso service_role) y entra a su área.
    const quitar = () => createAdminClient().auth.admin.updateUserById(sesion.userId, { app_metadata: { [MARCA_CAMBIO_PASSWORD]: false } });
    let { error: errMarca } = await quitar();
    if (errMarca) ({ error: errMarca } = await quitar()); // un reintento: un fallo pasajero no debe dejarla atrapada
    if (errMarca) {
      console.error("[cuenta] no se pudo quitar la marca de contraseña temporal:", errMarca.message);
      return { ok: false, mensaje: "Tu contraseña se cambió, pero no pudimos terminar el proceso. Cierra sesión, entra con la nueva y avisa al administrador si te vuelve a pedir el cambio." };
    }
    redirect(RUTA_INICIO[sesion.rol]);
  }
  return { ok: true, mensaje: "Contraseña actualizada." };
}
