"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { obtenerProveedorPagos } from "@/services/pagos";
import { asegurarClabe } from "@/services/pagos/procesar";
import { contratoCrearSchema, contratoEditarSchema } from "@/lib/validation/entidades";

const idValido = (id: string) => z.guid().safeParse(id).success;
const BUCKET = "contratos";

export async function crearContrato(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = contratoCrearSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  let path: string | null = null;
  const archivo = archivoDeForm(fd, "archivo_pdf");
  if (archivo) {
    const r = await subirArchivo(supabase, BUCKET, parsed.data.unidad_id, archivo, ["pdf"]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { archivo_pdf: r.mensaje }, valores: planoDeForm(fd) };
    path = r.path;
  }

  const { data: nuevo, error } = await supabase.from("contratos").insert({ ...parsed.data, archivo_pdf: path }).select("id, estado").single();
  if (error) {
    await borrarArchivo(supabase, BUCKET, path); // no dejar el PDF huérfano
    return estadoDb(error, fd);
  }
  // Rieles de cobro: cada contrato (borrador o activo) recibe su CLABE. Si falla, el contrato ya existe y la ficha ofrece «Generar CLABE».
  if (nuevo && ["borrador", "activo"].includes(nuevo.estado)) {
    const r = await asegurarClabe(supabase, obtenerProveedorPagos(), nuevo.id);
    if (!r.ok) console.error("[contratos] no se pudo asignar la CLABE:", r.mensaje);
  }
  revalidatePath("/admin/contratos");
  revalidatePath("/admin/unidades");
  redirect("/admin/contratos");
}

export async function actualizarContrato(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Contrato no válido." };
  const parsed = contratoEditarSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: actual } = await supabase.from("contratos").select("unidad_id, archivo_pdf").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, mensaje: "El contrato ya no existe.", valores: planoDeForm(fd) };

  let nuevoPath: string | undefined;
  const archivo = archivoDeForm(fd, "archivo_pdf");
  if (archivo) {
    // La carpeta es la unidad del contrato (inmutable): de ahí sale quién puede leer el PDF.
    const r = await subirArchivo(supabase, BUCKET, actual.unidad_id, archivo, ["pdf"]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { archivo_pdf: r.mensaje }, valores: planoDeForm(fd) };
    nuevoPath = r.path;
  }

  const { error } = await supabase.from("contratos").update({ ...parsed.data, ...(nuevoPath ? { archivo_pdf: nuevoPath } : {}) }).eq("id", id);
  if (error) {
    await borrarArchivo(supabase, BUCKET, nuevoPath);
    return estadoDb(error, fd);
  }
  if (nuevoPath) await borrarArchivo(supabase, BUCKET, actual.archivo_pdf);
  if (parsed.data.estado === "activo") await asegurarClabe(supabase, obtenerProveedorPagos(), id); // contratos que pasan a activo sin CLABE
  revalidatePath("/admin/contratos");
  revalidatePath(`/admin/contratos/${id}`);
  revalidatePath("/admin/unidades");
  return { ok: true, mensaje: "Cambios guardados.", valores: planoDeForm(fd) };
}

export async function eliminarContrato(id: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(id)) return { ok: false, mensaje: "Contrato no válido." };
  const supabase = await createClient();
  const { data: actual } = await supabase.from("contratos").select("archivo_pdf").eq("id", id).maybeSingle();
  const { error } = await supabase.from("contratos").delete().eq("id", id);
  if (error) {
    const e = estadoDb(error, fd, "eliminar");
    if (error.code === "23503") e.mensaje = "Este contrato ya tiene cargos o pagos y no se puede eliminar. Cámbialo a «Terminado» o «Cancelado».";
    return e;
  }
  await borrarArchivo(supabase, BUCKET, actual?.archivo_pdf);
  revalidatePath("/admin/contratos");
  revalidatePath("/admin/unidades");
  redirect("/admin/contratos");
}

/** «Generar CLABE» en la ficha del contrato (contratos anteriores a los rieles de cobro, o si el proveedor falló al crearlo). */
export async function generarClabe(id: string): Promise<void> {
  await requireAdmin();
  if (!idValido(id)) redirect("/admin/contratos");
  const supabase = await createClient();
  const r = await asegurarClabe(supabase, obtenerProveedorPagos(), id);
  revalidatePath(`/admin/contratos/${id}`);
  redirect(`/admin/contratos/${id}?${r.ok ? "ok=clabe" : "err=clabe"}`);
}
