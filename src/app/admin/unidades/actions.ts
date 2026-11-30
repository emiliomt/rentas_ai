"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { unidadSchema } from "@/lib/validation/entidades";

const idValido = (id: string) => z.guid().safeParse(id).success;

export async function crearUnidad(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = unidadSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const supabase = await createClient();
  const { error } = await supabase.from("unidades").insert({ ...parsed.data, estado: parsed.data.estado ?? "vacia" });
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/unidades");
  redirect("/admin/unidades");
}

export async function actualizarUnidad(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Unidad no válida." };
  const parsed = unidadSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: actual } = await supabase.from("unidades").select("estado").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, mensaje: "La unidad ya no existe.", valores: planoDeForm(fd) };
  // Con contrato activo el estado lo manda el contrato: no se toca desde aquí.
  const { estado, ...resto } = parsed.data;
  const cambios = actual.estado === "rentada" || !estado ? resto : { ...resto, estado };

  const { error } = await supabase.from("unidades").update(cambios).eq("id", id);
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/unidades");
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarUnidad(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Unidad no válida." };
  const supabase = await createClient();
  const { error } = await supabase.from("unidades").delete().eq("id", id);
  if (error) return estadoDb(error, fd, "eliminar");
  revalidatePath("/admin/unidades");
  redirect("/admin/unidades");
}
