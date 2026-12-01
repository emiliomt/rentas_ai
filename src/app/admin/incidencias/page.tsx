import { Encabezado, Filtros, Insignia, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { diasEntre, formatFecha, hoyMx } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { ETIQUETA_ESTADO_INC, ETIQUETA_PRIORIDAD, ORDEN_PRIORIDAD, TONO_ESTADO_INC, TONO_PRIORIDAD } from "./campos";

export const metadata = { title: "Incidencias" };

type Fila = {
  id: string; descripcion: string; prioridad: string; estado: string; fecha: string; fotos: string[];
  unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
};

const VISTAS: Record<string, { etiqueta: string; estados: string[] | null }> = {
  cerradas: { etiqueta: "Resueltas y cerradas", estados: ["resuelta", "cerrada"] },
  todas: { etiqueta: "Todas", estados: null },
};

export default async function IncidenciasPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const { vista } = await searchParams;
  const actual = vista && vista in VISTAS ? vista : undefined; // por defecto: abiertas y en proceso
  const estados = actual ? VISTAS[actual]!.estados : ["abierta", "en_proceso"];

  const supabase = await createClient();
  let consulta = supabase.from("incidencias").select("id, descripcion, prioridad, estado, fecha, fotos, unidades(identificador, propiedades(nombre))");
  if (estados) consulta = consulta.in("estado", estados);
  const { data, error } = await consulta;
  const hoy = hoyMx();
  const filas = ((data ?? []) as unknown as Fila[]).sort(
    (a, b) => (ORDEN_PRIORIDAD[a.prioridad] ?? 9) - (ORDEN_PRIORIDAD[b.prioridad] ?? 9) || a.fecha.localeCompare(b.fecha));

  return (
    <div>
      <Encabezado titulo="Incidencias" accionHref="/admin/incidencias/nuevo" accionEtiqueta="+ Incidencia" />
      <Filtros base="/admin/incidencias" param="vista" actual={actual} etiquetaTodos="Abiertas"
        opciones={Object.entries(VISTAS).map(([valor, v]) => ({ valor, etiqueta: v.etiqueta }))} />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje={actual ? "No hay incidencias en esta vista." : "No hay incidencias abiertas. 🎉"} href="/admin/incidencias/nuevo" etiqueta="Registrar incidencia" />
      ) : (
        <Lista>
          {filas.map((i) => (
            <ItemLista key={i.id} href={`/admin/incidencias/${i.id}`} titulo={i.descripcion}
              subtitulo={`${un(i.unidades?.propiedades)?.nombre ?? "—"} · ${i.unidades?.identificador ?? "—"} · ${formatFecha(i.fecha)}${["abierta", "en_proceso"].includes(i.estado) ? ` · hace ${diasEntre(i.fecha, hoy)} d` : ""}${i.fotos?.length ? ` · ${i.fotos.length} 📷` : ""}`}
              derecha={
                <div className="space-y-1">
                  <Insignia tono={TONO_PRIORIDAD[i.prioridad]}>{ETIQUETA_PRIORIDAD[i.prioridad]}</Insignia>
                  <div><Insignia tono={TONO_ESTADO_INC[i.estado]}>{ETIQUETA_ESTADO_INC[i.estado]}</Insignia></div>
                </div>} />
          ))}
        </Lista>
      )}
    </div>
  );
}
