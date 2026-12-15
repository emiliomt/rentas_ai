import type { SupabaseClient } from "@supabase/supabase-js";
import type { Opcion } from "@/components/crud/tipos";
import { un } from "@/lib/consultas";

const ETIQUETA_ESTADO: Record<string, string> = { rentada: "Rentada", vacia: "Vacía", en_colocacion: "En colocación", mantenimiento: "Mantenimiento" };

type U = { id: string; identificador: string; estado: string; propiedades: { nombre: string } | { nombre: string }[] | null };

/** «Propiedad · Unidad (estado)», ordenadas. Para selects de unidad. */
export async function cargarUnidades(supabase: SupabaseClient): Promise<Opcion[]> {
  const { data } = await supabase.from("unidades").select("id, identificador, estado, propiedades(nombre)");
  return ((data ?? []) as unknown as U[])
    .map((x) => ({ valor: x.id, etiqueta: `${un(x.propiedades)?.nombre ?? "—"} · ${x.identificador} (${ETIQUETA_ESTADO[x.estado] ?? x.estado})` }))
    .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true }));
}
