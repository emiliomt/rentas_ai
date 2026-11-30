"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { propietarioSchema } from "@/lib/validation/entidades";

const idValido = (id: string) => z.guid().safeParse(id).success;

export async function crearPropietario(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = propietarioSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data, error } = await supabase.from("propietarios").insert(parsed.data).select("id").single();
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/propietarios");
  redirect(`/admin/propietarios/${data.id}`); // siguiente paso natural: crear su acceso al portal
}

export async function actualizarPropietario(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Propietario no válido." };
  const parsed = propietarioSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data, error } = await supabase.from("propietarios").update(parsed.data).eq("id", id).select("id");
  if (error) return estadoDb(error, fd);
  if (!data?.length) return { ok: false, mensaje: "El propietario ya no existe.", valores: planoDeForm(fd) };
  revalidatePath("/admin/propietarios");

  // Si ya tiene acceso al portal, el correo de inicio de sesión sigue al del propietario.
  const { data: perfil } = await supabase.from("profiles").select("id").eq("propietario_id", id).maybeSingle();
  if (perfil) {
    const { error: errAuth } = await createAdminClient().auth.admin.updateUserById(perfil.id, { email: parsed.data.email, email_confirm: true });
    if (errAuth) {
      console.error("[acceso] no se pudo sincronizar el correo", errAuth.message);
      return { ok: false, mensaje: "Se guardaron los cambios, pero no se pudo actualizar el correo de acceso al portal (¿ya lo usa otro usuario?).", valores: planoDeForm(fd) };
    }
  }
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarPropietario(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Propietario no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("propietarios").delete().eq("id", id);
  if (error) {
    const e = estadoDb(error, fd, "eliminar");
    // Con acceso al portal activo la FK también bloquea: orienta al operador.
    if (error.code === "23503") e.mensaje += " Si tiene acceso al portal, revócalo primero.";
    return e;
  }
  revalidatePath("/admin/propietarios");
  redirect("/admin/propietarios");
}
