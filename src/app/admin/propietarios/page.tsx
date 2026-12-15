import { etiquetaComision } from "@/domain/comision";
import { Buscador, Encabezado, Insignia, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { termino } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Propietarios" };

type Fila = {
  id: string; nombre: string; email: string; telefono: string | null; comision_pct: number; tipo_comision?: string; comision_valor?: number; comision_tope?: number | null; comision_colocacion?: number;
  propiedades: { count: number }[]; profiles: { id: string }[];
};

export default async function PropietariosPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const t = termino(q);
  const supabase = await createClient();
  let consulta = supabase.from("propietarios").select("id, nombre, email, telefono, comision_pct, tipo_comision, comision_valor, comision_tope, comision_colocacion, propiedades(count), profiles(id)").order("nombre");
  if (t) consulta = consulta.ilike("nombre", `%${t}%`);
  const { data, error } = await consulta;
  const filas = (data ?? []) as unknown as Fila[];

  return (
    <div>
      <Encabezado titulo="Propietarios" accionHref="/admin/propietarios/nuevo" />
      <Buscador q={q} placeholder="Buscar por nombre…" />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje={t ? "Sin resultados." : "Aún no hay propietarios."} href="/admin/propietarios/nuevo" etiqueta="Agregar propietario" />
      ) : (
        <Lista>
          {filas.map((p) => (
            <ItemLista key={p.id} href={`/admin/propietarios/${p.id}`} titulo={p.nombre}
              subtitulo={`${p.email}${p.telefono ? " · " + p.telefono : ""} · ${p.propiedades[0]?.count ?? 0} propiedades`}
              derecha={<div className="space-y-1"><div>{etiquetaComision({ tipo: p.tipo_comision, valor: p.comision_valor ?? p.comision_pct, tope: p.comision_tope })}</div>
                {p.profiles.length ? <Insignia tono="verde">Portal</Insignia> : <Insignia>Sin acceso</Insignia>}</div>} />
          ))}
        </Lista>
      )}
    </div>
  );
}
