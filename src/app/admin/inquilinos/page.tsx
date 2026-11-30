import { Buscador, Encabezado, Insignia, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { termino } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Inquilinos" };

export default async function InquilinosPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const t = termino(q);
  const supabase = await createClient();
  let consulta = supabase.from("inquilinos").select("id, nombre, telefono, email, aval_archivo").order("nombre");
  if (t) consulta = consulta.ilike("nombre", `%${t}%`);
  const { data, error } = await consulta;
  const filas = data ?? [];
  return (
    <div>
      <Encabezado titulo="Inquilinos" accionHref="/admin/inquilinos/nuevo" />
      <Buscador q={q} placeholder="Buscar por nombre…" />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje={t ? "Sin resultados." : "Aún no hay inquilinos."} href="/admin/inquilinos/nuevo" etiqueta="Agregar inquilino" />
      ) : (
        <Lista>
          {filas.map((i) => (
            <ItemLista key={i.id} href={`/admin/inquilinos/${i.id}`} titulo={i.nombre}
              subtitulo={[i.telefono, i.email].filter(Boolean).join(" · ") || "Sin datos de contacto"}
              derecha={i.aval_archivo ? <Insignia tono="azul">Aval adjunto</Insignia> : null} />
          ))}
        </Lista>
      )}
    </div>
  );
}
