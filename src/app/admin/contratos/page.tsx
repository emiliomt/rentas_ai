import { Encabezado, Filtros, Insignia, ItemLista, Lista, ListaVacia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { diasEntre, formatFecha, hoyMx } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { ESTADOS_CONTRATO, TONO_CONTRATO } from "./campos";

export const metadata = { title: "Contratos" };

type Fila = {
  id: string; estado: string; renta_mensual: number; fecha_inicio: string; fecha_fin: string; tiene_garantia?: boolean; poliza_vigencia?: string | null;
  unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
  inquilinos: { nombre: string } | { nombre: string }[] | null;
};

export default async function ContratosPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const valido = ESTADOS_CONTRATO.some((e) => e.valor === estado) ? estado : undefined;
  const supabase = await createClient();
  let consulta = supabase.from("contratos")
    .select("id, estado, renta_mensual, fecha_inicio, fecha_fin, tiene_garantia, poliza_vigencia, unidades(identificador, propiedades(nombre)), inquilinos(nombre)")
    .order("fecha_fin");
  if (valido) consulta = consulta.eq("estado", valido);
  const { data, error } = await consulta;
  const filas = (data ?? []) as unknown as Fila[];
  const hoy = hoyMx();

  return (
    <div>
      <Encabezado titulo="Contratos" accionHref="/admin/contratos/nuevo" />
      <Filtros base="/admin/contratos" param="estado" actual={valido} opciones={ESTADOS_CONTRATO} />
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje="No hay contratos con ese filtro." href="/admin/contratos/nuevo" etiqueta="Agregar contrato" />
      ) : (
        <Lista>
          {filas.map((c) => {
            const dias = diasEntre(hoy, c.fecha_fin);
            const activo = c.estado === "activo";
            return (
              <ItemLista key={c.id} href={`/admin/contratos/${c.id}`}
                titulo={`${un(c.unidades?.propiedades)?.nombre ?? "—"} · ${c.unidades?.identificador ?? "—"}`}
                subtitulo={`${un(c.inquilinos)?.nombre ?? "—"} · ${formatFecha(c.fecha_inicio)} – ${formatFecha(c.fecha_fin)}${c.tiene_garantia ? ` · Con garantía${c.poliza_vigencia ? ` (póliza hasta ${formatFecha(c.poliza_vigencia)})` : ""}` : ""}`}
                derecha={
                  <div className="space-y-1">
                    <div className="font-medium">{formatMXN(c.renta_mensual)}</div>
                    {activo && dias < 0 ? <Insignia tono="rojo">Vencido hace {-dias} d</Insignia>
                      : activo && dias <= 60 ? <Insignia tono="ambar">Vence en {dias} d</Insignia>
                      : <Insignia tono={TONO_CONTRATO[c.estado]}>{c.estado}</Insignia>}
                  </div>} />
            );
          })}
        </Lista>
      )}
    </div>
  );
}
