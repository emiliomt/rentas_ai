"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivosDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { incidenciaCrearSchema, incidenciaEditarSchema } from "@/lib/validation/operacion";
import { MAX_FOTOS_POR_ENVIO, MAX_FOTOS_TOTAL } from "./campos";

const idValido = (id: string) => z.guid().safeParse(id).success;
const BUCKET = "incidencias";
const FOTOS = ["jpeg", "png", "webp", "heic"] as const;

/** Sube todas las fotos o ninguna: si una falla, borra las que ya subió. */
async function subirFotos(supabase: Awaited<ReturnType<typeof createClient>>, unidadId: string, archivos: File[]) {
  const subidas: string[] = [];
  for (const f of archivos) {
    const r = await subirArchivo(supabase, BUCKET, unidadId, f, [...FOTOS]);
    if (!r.ok) {
      await Promise.all(subidas.map((p) => borrarArchivo(supabase, BUCKET, p)));
      return { ok: false as const, mensaje: `${f.name}: ${r.mensaje}` };
    }
    subidas.push(r.path);
  }
  return { ok: true as const, paths: subidas };
}

export async function crearIncidencia(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = incidenciaCrearSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const archivos = archivosDeForm(fd, "fotos");
  if (archivos.length > MAX_FOTOS_POR_ENVIO) {
    return { ok: false, mensaje: `Máximo ${MAX_FOTOS_POR_ENVIO} fotos por envío.`, errores: { fotos: `Máximo ${MAX_FOTOS_POR_ENVIO} fotos` }, valores: planoDeForm(fd) };
  }
  const supabase = await createClient();
  const fotos = await subirFotos(supabase, parsed.data.unidad_id, archivos);
  if (!fotos.ok) return { ok: false, mensaje: fotos.mensaje, errores: { fotos: fotos.mensaje }, valores: planoDeForm(fd) };

  const { data, error } = await supabase.rpc("create_incident", {
    p_unidad_id: parsed.data.unidad_id, p_descripcion: parsed.data.descripcion, p_prioridad: parsed.data.prioridad, p_fotos: fotos.paths,
  });
  if (error) {
    await Promise.all(fotos.paths.map((p) => borrarArchivo(supabase, BUCKET, p)));
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/incidencias");
  revalidatePath("/admin");
  redirect(`/admin/incidencias/${data as string}?ok=creada`);
}

export async function actualizarIncidencia(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Incidencia no válida." };
  const parsed = incidenciaEditarSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: actual } = await supabase.from("incidencias").select("unidad_id, fotos").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, mensaje: "La incidencia ya no existe.", valores: planoDeForm(fd) };

  const archivos = archivosDeForm(fd, "fotos");
  const previas: string[] = actual.fotos ?? [];
  if (archivos.length > MAX_FOTOS_POR_ENVIO || previas.length + archivos.length > MAX_FOTOS_TOTAL) {
    const m = `Máximo ${MAX_FOTOS_POR_ENVIO} fotos por envío y ${MAX_FOTOS_TOTAL} en total.`;
    return { ok: false, mensaje: m, errores: { fotos: m }, valores: planoDeForm(fd) };
  }
  const nuevas = await subirFotos(supabase, actual.unidad_id, archivos);
  if (!nuevas.ok) return { ok: false, mensaje: nuevas.mensaje, errores: { fotos: nuevas.mensaje }, valores: planoDeForm(fd) };

  // resuelta_en la maneja un trigger de la base según el estado.
  const { error } = await supabase.rpc("update_incident", {
    p_incidencia_id: id, p_descripcion: parsed.data.descripcion, p_prioridad: parsed.data.prioridad, p_estado: parsed.data.estado,
    p_fotos: [...previas, ...nuevas.paths],
  });
  if (error) {
    await Promise.all(nuevas.paths.map((p) => borrarArchivo(supabase, BUCKET, p)));
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/incidencias");
  revalidatePath(`/admin/incidencias/${id}`);
  revalidatePath("/admin");
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

/** Quita una foto. Solo acepta rutas que ya pertenecen a esa incidencia. */
export async function quitarFoto(id: string, fd: FormData): Promise<void> {
  await requireAdmin();
  const path = fd.get("path");
  if (!idValido(id) || typeof path !== "string") return;
  const supabase = await createClient();
  const { data: actual } = await supabase.from("incidencias").select("descripcion, prioridad, estado, fotos").eq("id", id).maybeSingle();
  const fotos: string[] = actual?.fotos ?? [];
  if (!actual || !fotos.includes(path)) return;
  const { error } = await supabase.rpc("update_incident", {
    p_incidencia_id: id, p_descripcion: actual.descripcion, p_prioridad: actual.prioridad, p_estado: actual.estado,
    p_fotos: fotos.filter((f) => f !== path),
  });
  if (!error) await borrarArchivo(supabase, BUCKET, path);
  revalidatePath(`/admin/incidencias/${id}`);
}

export async function eliminarIncidencia(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Incidencia no válida." };
  const supabase = await createClient();
  const { data: actual } = await supabase.from("incidencias").select("fotos").eq("id", id).maybeSingle();
  const { error } = await supabase.rpc("delete_incident", { p_incidencia_id: id });
  if (error) return estadoDb(error, fd, "eliminar");
  await Promise.all((actual?.fotos ?? []).map((p: string) => borrarArchivo(supabase, BUCKET, p)));
  revalidatePath("/admin/incidencias");
  revalidatePath("/admin");
  redirect("/admin/incidencias");
}
