import type { SupabaseClient } from "@supabase/supabase-js";
import type { Opcion } from "@/components/crud/tipos";
import { cargarUnidades } from "@/lib/opciones";

/** Opciones de unidad e inquilino para los formularios de contrato. */
export async function cargarOpciones(supabase: SupabaseClient): Promise<{ unidades: Opcion[]; inquilinos: Opcion[] }> {
  const [unidades, { data: i }] = await Promise.all([
    cargarUnidades(supabase),
    supabase.from("inquilinos").select("id, nombre").order("nombre"),
  ]);
  return { unidades, inquilinos: (i ?? []).map((x) => ({ valor: x.id as string, etiqueta: x.nombre as string })) };
}
