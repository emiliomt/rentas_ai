import { Encabezado, Filtros, Flash, Insignia, ItemLista, Lista, ListaVacia, SelectorMes } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { finDeMes, formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import { aCentavos, formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { CATEGORIAS } from "./campos";

export const metadata = { title: "Gastos" };

type Fila = {
  id: string; concepto: string; categoria: string; monto: number; fecha: string; proveedor: string | null;
  comprobante_path: string | null; cobrar_a_propietario: boolean; liquidacion_id: string | null; aprobacion: string;
  unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
};

export default async function GastosPage({ searchParams }: { searchParams: Promise<{ mes?: string; categoria?: string; ok?: string }> }) {
  const sp = await searchParams;
  const mes = mesDeParametro(sp.mes) ?? primerDiaMes(hoyMx());
  const categoria = sp.categoria && sp.categoria in CATEGORIAS ? sp.categoria : undefined;

  const supabase = await createClient();
  let consulta = supabase
    .from("gastos")
    .select("id, concepto, categoria, monto, fecha, proveedor, comprobante_path, cobrar_a_propietario, liquidacion_id, aprobacion, unidades(identificador, propiedades(nombre))")
    .gte("fecha", mes).lte("fecha", finDeMes(mes)).order("fecha", { ascending: false });
  if (categoria) consulta = consulta.eq("categoria", categoria);
  const { data, error } = await consulta;
  const filas = (data ?? []) as unknown as Fila[];

  const total = filas.reduce((s, g) => s + aCentavos(g.monto), 0);
  const cobrable = filas.filter((g) => g.cobrar_a_propietario).reduce((s, g) => s + aCentavos(g.monto), 0);

  return (
    <div>
      <Encabezado titulo="Gastos" accionHref="/admin/gastos/nuevo" accionEtiqueta="+ Gasto" />
      <Flash clave={sp.ok} mensajes={{ creado: "Gasto guardado.", eliminado: "Gasto eliminado." }} />
      <SelectorMes base="/admin/gastos" mes={mes} anterior={sumarMeses(mes, -1)} siguiente={sumarMeses(mes, 1)}
        etiqueta={formatPeriodo(mes)} extra={categoria ? `&categoria=${categoria}` : ""} />
      <Filtros base="/admin/gastos" param="categoria" actual={categoria} extra={`&mes=${mes.slice(0, 7)}`}
        opciones={Object.entries(CATEGORIAS).map(([valor, etiqueta]) => ({ valor, etiqueta }))} />

      <div className="mb-4 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl border border-stone-200 bg-white px-2 py-3">
          <div className="text-xs text-stone-500">Total del mes</div><div className="font-semibold">{formatMXN(total / 100)}</div>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white px-2 py-3">
          <div className="text-xs text-stone-500">Se cobra al propietario</div><div className="font-semibold">{formatMXN(cobrable / 100)}</div>
        </div>
      </div>

      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!error && filas.length === 0 ? (
        <ListaVacia mensaje={`Sin gastos en ${formatPeriodo(mes)}.`} href="/admin/gastos/nuevo" etiqueta="Capturar gasto" />
      ) : (
        <Lista>
          {filas.map((g) => (
            <ItemLista key={g.id} href={`/admin/gastos/${g.id}`} titulo={g.concepto}
              subtitulo={`${formatFecha(g.fecha)} · ${un(g.unidades?.propiedades)?.nombre ?? "—"} · ${g.unidades?.identificador ?? "—"}${g.proveedor ? " · " + g.proveedor : ""}`}
              derecha={
                <div className="space-y-1">
                  <div className="font-medium">{formatMXN(g.monto)}</div>
                  <div className="flex flex-wrap justify-end gap-1">
                    {g.aprobacion === "pendiente_aprobacion_propietario" ? <Insignia tono="ambar">Pendiente de aprobación</Insignia> : null}
                    {g.aprobacion === "rechazado" ? <Insignia>Rechazado</Insignia> : null}
                    {g.liquidacion_id ? <Insignia>Liquidado</Insignia> : g.aprobacion === "rechazado" ? null : g.cobrar_a_propietario ? <Insignia tono="azul">Cobrable</Insignia> : <Insignia>Absorbe Anzu</Insignia>}
                    {!g.comprobante_path ? <Insignia tono="ambar">Sin comprobante</Insignia> : null}
                  </div>
                </div>} />
          ))}
        </Lista>
      )}
    </div>
  );
}
