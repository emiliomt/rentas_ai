import type { SupabaseClient } from "@supabase/supabase-js";
import type { Opcion } from "@/components/crud/tipos";
import { un } from "@/lib/consultas";
import { ETIQUETA_ESTADO_UNIDAD } from "../unidades/campos";

type U = { id: string; identificador: string; estado: string; propiedades: { nombre: string } | { nombre: string }[] | null };

/** Opciones de unidad e inquilino para los formularios de contrato. */
export async function cargarOpciones(supabase: SupabaseClient): Promise<{ unidades: Opcion[]; inquilinos: Opcion[] }> {
  const [{ data: u }, { data: i }] = await Promise.all([
    supabase.from("unidades").select("id, identificador, estado, propiedades(nombre)"),
    supabase.from("inquilinos").select("id, nombre").order("nombre"),
  ]);
  const unidades = ((u ?? []) as unknown as U[])
    .map((x) => ({ valor: x.id, etiqueta: `${un(x.propiedades)?.nombre ?? "—"} · ${x.identificador} (${ETIQUETA_ESTADO_UNIDAD[x.estado] ?? x.estado})` }))
    .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true }));
  const inquilinos = (i ?? []).map((x) => ({ valor: x.id as string, etiqueta: x.nombre as string }));
  return { unidades, inquilinos };
}
