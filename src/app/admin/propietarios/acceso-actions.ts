"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MARCA_CAMBIO_PASSWORD } from "@/domain/acceso";
import { requireAdmin } from "@/lib/auth";
import type { EstadoForm } from "@/lib/crud";
import { generarPasswordTemporal } from "@/lib/password";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const ID_INVALIDO: EstadoForm = { ok: false, mensaje: "Propietario no válido." };
const ERROR_GENERICO = (e: { message?: string }): EstadoForm => {
  console.error("[acceso]", e.message);
  return { ok: false, mensaje: "No se pudo completar la operación. Intenta de nuevo." };
};

/** Crea el usuario de Auth + su perfil `propietario`. Devuelve una contraseña temporal que se muestra una sola vez. */
export async function crearAcceso(propietarioId: string, _previo: EstadoForm): Promise<EstadoForm> {
  await requireAdmin();
  if (!z.guid().safeParse(propietarioId).success) return ID_INVALIDO;

  const supabase = await createClient(); // sesión del admin: valida existencia vía RLS
  const { data: prop } = await supabase.from("propietarios").select("id, nombre, email").eq("id", propietarioId).maybeSingle();
  if (!prop) return { ok: false, mensaje: "El propietario ya no existe." };
  const { data: previo } = await supabase.from("profiles").select("id").eq("propietario_id", propietarioId).maybeSingle();
  if (previo) return { ok: false, mensaje: "Este propietario ya tiene acceso." };

  const admin = createAdminClient();
  const password = generarPasswordTemporal();
  const { data: creado, error } = await admin.auth.admin.createUser({
    email: prop.email, password, email_confirm: true,
    app_metadata: { [MARCA_CAMBIO_PASSWORD]: true }, // contraseña temporal: la cambia en su primer ingreso
  });
  if (error || !creado.user) {
    if (error?.message?.toLowerCase().includes("already")) {
      return { ok: false, mensaje: "Ya existe un usuario con ese correo. Revisa que no sea de otra persona." };
    }
    return ERROR_GENERICO(error ?? { message: "sin usuario" });
  }
  const { error: errPerfil } = await admin.from("profiles").insert({
    id: creado.user.id, rol: "propietario", propietario_id: propietarioId, nombre: prop.nombre,
  });
  if (errPerfil) {
    await admin.auth.admin.deleteUser(creado.user.id); // no dejar usuarios huérfanos sin perfil
    return ERROR_GENERICO(errPerfil);
  }
  revalidatePath(`/admin/propietarios/${propietarioId}`);
  return { ok: true, mensaje: `Acceso creado para ${prop.email}.`, secreto: password };
}

export async function restablecerAcceso(propietarioId: string, _previo: EstadoForm): Promise<EstadoForm> {
  await requireAdmin();
  if (!z.guid().safeParse(propietarioId).success) return ID_INVALIDO;
  const supabase = await createClient();
  const { data: perfil } = await supabase.from("profiles").select("id").eq("propietario_id", propietarioId).maybeSingle();
  if (!perfil) return { ok: false, mensaje: "Este propietario aún no tiene acceso." };

  const password = generarPasswordTemporal();
  const { error } = await createAdminClient().auth.admin.updateUserById(perfil.id, {
    password, app_metadata: { [MARCA_CAMBIO_PASSWORD]: true },
  });
  if (error) return ERROR_GENERICO(error);
  return { ok: true, mensaje: "Contraseña restablecida.", secreto: password };
}

export async function revocarAcceso(propietarioId: string, _previo: EstadoForm): Promise<EstadoForm> {
  await requireAdmin();
  if (!z.guid().safeParse(propietarioId).success) return ID_INVALIDO;
  const supabase = await createClient();
  const { data: perfil } = await supabase.from("profiles").select("id").eq("propietario_id", propietarioId).maybeSingle();
  if (!perfil) return { ok: true, mensaje: "Este propietario no tenía acceso." };

  const { error } = await createAdminClient().auth.admin.deleteUser(perfil.id); // el perfil cae por ON DELETE CASCADE
  if (error) return ERROR_GENERICO(error);
  revalidatePath(`/admin/propietarios/${propietarioId}`);
  return { ok: true, mensaje: "Acceso revocado." };
}
