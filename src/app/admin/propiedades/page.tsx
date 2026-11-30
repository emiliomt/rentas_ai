import { Encabezado, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Propiedades" };

type Fila = {
  id: string; nombre: string; ciudad: string;
  propietarios: { nombre: string } | { nombre: string }[] | null; unidades: { count: number }[];
};

export default async function PropiedadesPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("propiedades").select("id, nombre, ciudad, propietarios(nombre), unidades(count)").order("nombre");
  const filas = (data ?? []) as unknown as Fila[];
  return (
    <div>
      <Encabezado titulo="Propiedades" accionHref="/admin/propiedades/nuevo" />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje="Aún no hay propiedades." href="/admin/propiedades/nuevo" etiqueta="Agregar propiedad" />
      ) : (
        <Lista>
          {filas.map((p) => (
            <ItemLista key={p.id} href={`/admin/propiedades/${p.id}`} titulo={p.nombre}
              subtitulo={`${p.ciudad} · ${un(p.propietarios)?.nombre ?? "—"}`}
              derecha={`${p.unidades[0]?.count ?? 0} unidades`} />
          ))}
        </Lista>
      )}
    </div>
  );
}
