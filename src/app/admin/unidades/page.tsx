import { Encabezado, Filtros, Insignia, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";
import { ETIQUETA_ESTADO_UNIDAD, TONO_ESTADO_UNIDAD } from "./campos";

export const metadata = { title: "Unidades" };

type Fila = { id: string; identificador: string; estado: string; propiedades: { nombre: string } | { nombre: string }[] | null };

export default async function UnidadesPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const valido = estado && estado in ETIQUETA_ESTADO_UNIDAD ? estado : undefined;
  const supabase = await createClient();
  let consulta = supabase.from("unidades").select("id, identificador, estado, propiedades(nombre)").order("identificador");
  if (valido) consulta = consulta.eq("estado", valido);
  const { data, error } = await consulta;
  const filas = ((data ?? []) as unknown as Fila[]).sort((a, b) =>
    (un(a.propiedades)?.nombre ?? "").localeCompare(un(b.propiedades)?.nombre ?? "", "es") || a.identificador.localeCompare(b.identificador, "es", { numeric: true }));

  return (
    <div>
      <Encabezado titulo="Unidades" accionHref="/admin/unidades/nuevo" />
      <Filtros base="/admin/unidades" param="estado" actual={valido}
        opciones={Object.entries(ETIQUETA_ESTADO_UNIDAD).map(([valor, etiqueta]) => ({ valor, etiqueta }))} />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje="No hay unidades con ese filtro." href="/admin/unidades/nuevo" etiqueta="Agregar unidad" />
      ) : (
        <Lista>
          {filas.map((u) => (
            <ItemLista key={u.id} href={`/admin/unidades/${u.id}`} titulo={u.identificador} subtitulo={un(u.propiedades)?.nombre}
              derecha={<Insignia tono={TONO_ESTADO_UNIDAD[u.estado]}>{ETIQUETA_ESTADO_UNIDAD[u.estado]}</Insignia>} />
          ))}
        </Lista>
      )}
    </div>
  );
}
