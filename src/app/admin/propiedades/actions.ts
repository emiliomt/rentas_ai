"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { propiedadSchema } from "@/lib/validation/entidades";

const idValido = (id: string) => z.guid().safeParse(id).success;

export async function crearPropiedad(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = propiedadSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const supabase = await createClient();
  const { error } = await supabase.from("propiedades").insert(parsed.data);
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/propiedades");
  redirect("/admin/propiedades");
}

export async function actualizarPropiedad(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Propiedad no válida." };
  const parsed = propiedadSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const supabase = await createClient();
  const { data, error } = await supabase.from("propiedades").update(parsed.data).eq("id", id).select("id");
  if (error) return estadoDb(error, fd);
  if (!data?.length) return { ok: false, mensaje: "La propiedad ya no existe.", valores: planoDeForm(fd) };
  revalidatePath("/admin/propiedades");
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarPropiedad(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Propiedad no válida." };
  const supabase = await createClient();
  const { error } = await supabase.from("propiedades").delete().eq("id", id);
  if (error) return estadoDb(error, fd, "eliminar");
  revalidatePath("/admin/propiedades");
  redirect("/admin/propiedades");
}
