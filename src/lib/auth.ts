import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MARCA_CAMBIO_PASSWORD, RUTA_CUENTA_FORZADA, RUTA_INICIO, type Rol } from "@/domain/acceso";

export type Sesion = {
  userId: string;
  email: string | undefined;
  rol: Rol;
  propietarioId: string | null;
  nombre: string;
  /** Entró con una contraseña temporal: debe cambiarla antes de usar la app. */
  debeCambiarPassword: boolean;
};

/** Sesión + perfil del usuario actual (memoizada por petición). null si no hay sesión o perfil. */
export const getSesion = cache(async (): Promise<Sesion | null> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: perfil, error } = await supabase
    .from("profiles")
    .select("rol, propietario_id, nombre")
    .eq("id", user.id)
    .maybeSingle();
  if (error) console.error(`[auth] no se pudo leer profiles: ${error.code ?? ""} ${error.message}`);
  if (!perfil) return null;
  return {
    userId: user.id,
    email: user.email,
    rol: perfil.rol as Rol,
    propietarioId: perfil.propietario_id,
    nombre: perfil.nombre,
    debeCambiarPassword: user.app_metadata?.[MARCA_CAMBIO_PASSWORD] === true,
  };
});

export async function requireAdmin(): Promise<Sesion> {
  const s = await getSesion();
  if (!s) redirect("/login");
  if (s.debeCambiarPassword) redirect(RUTA_CUENTA_FORZADA);
  if (s.rol !== "admin") redirect(RUTA_INICIO[s.rol]);
  return s;
}

export async function requirePropietario(): Promise<Sesion & { propietarioId: string }> {
  const s = await getSesion();
  if (!s) redirect("/login");
  if (s.debeCambiarPassword) redirect(RUTA_CUENTA_FORZADA);
  if (s.rol !== "propietario" || !s.propietarioId) redirect(RUTA_INICIO.admin);
  return { ...s, propietarioId: s.propietarioId };
}
