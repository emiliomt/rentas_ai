"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { inquilinoSchema } from "@/lib/validation/entidades";

const idValido = (id: string) => z.guid().safeParse(id).success;
const BUCKET = "inquilinos";

export async function crearInquilino(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = inquilinoSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);
  const supabase = await createClient();
  const { data, error } = await supabase.from("inquilinos").insert(parsed.data).select("id").single();
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/inquilinos");
  redirect(`/admin/inquilinos/${data.id}`); // ahí se puede adjuntar el aval
}

export async function actualizarInquilino(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Inquilino no válido." };
  const parsed = inquilinoSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: actual } = await supabase.from("inquilinos").select("aval_archivo").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, mensaje: "El inquilino ya no existe.", valores: planoDeForm(fd) };

  let nuevoPath: string | undefined;
  const archivo = archivoDeForm(fd, "aval_archivo");
  if (archivo) {
    const r = await subirArchivo(supabase, BUCKET, id, archivo, ["pdf", "jpeg", "png", "webp", "heic"]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { aval_archivo: r.mensaje }, valores: planoDeForm(fd) };
    nuevoPath = r.path;
  }

  const { error } = await supabase.from("inquilinos").update({ ...parsed.data, ...(nuevoPath ? { aval_archivo: nuevoPath } : {}) }).eq("id", id);
  if (error) {
    await borrarArchivo(supabase, BUCKET, nuevoPath);
    return estadoDb(error, fd);
  }
  if (nuevoPath) await borrarArchivo(supabase, BUCKET, actual.aval_archivo);
  revalidatePath("/admin/inquilinos");
  revalidatePath(`/admin/inquilinos/${id}`);
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarInquilino(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Inquilino no válido." };
  const supabase = await createClient();
  const { data: actual } = await supabase.from("inquilinos").select("aval_archivo").eq("id", id).maybeSingle();
  const { error } = await supabase.from("inquilinos").delete().eq("id", id);
  if (error) return estadoDb(error, fd, "eliminar");
  await borrarArchivo(supabase, BUCKET, actual?.aval_archivo);
  revalidatePath("/admin/inquilinos");
  redirect("/admin/inquilinos");
}
