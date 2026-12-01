import { Encabezado, Filtros, Insignia, ItemLista, Lista, SelectorMes } from "@/components/crud/ui";
import { diasAtraso, resumenMes, saldoCentavos, type CargoBase, type EstadoCargo } from "@/domain/cobranza";
import { un } from "@/lib/consultas";
import { formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { ETIQUETA_CARGO, TONO_CARGO } from "./campos";

export const metadata = { title: "Cobranza" };

type Fila = CargoBase & {
  periodo: string;
  contratos: {
    unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
    inquilinos: { nombre: string } | { nombre: string }[] | null;
  } | null;
};

const ORDEN: Record<EstadoCargo, number> = { vencido: 0, parcial: 1, pendiente: 2, pagado: 3 };

export default async function CobranzaPage({ searchParams }: { searchParams: Promise<{ mes?: string; estado?: string }> }) {
  const sp = await searchParams;
  const hoy = hoyMx();
  const mes = mesDeParametro(sp.mes) ?? primerDiaMes(hoy);
  const estado = sp.estado && sp.estado in ETIQUETA_CARGO ? (sp.estado as EstadoCargo) : undefined;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("cargos")
    .select("id, periodo, monto, vence, estado, pagos(monto), contratos(unidades(identificador, propiedades(nombre)), inquilinos(nombre))")
    .eq("periodo", mes);
  const todos = (data ?? []) as unknown as Fila[];
  const resumen = resumenMes(todos);
  const filas = todos
    .filter((c) => !estado || c.estado === estado)
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.vence.localeCompare(b.vence));
  const extraMes = `&mes=${mes.slice(0, 7)}`;

  return (
    <div>
      <Encabezado titulo="Cobranza" />
      <SelectorMes base="/admin/cobranza" mes={mes} anterior={sumarMeses(mes, -1)} siguiente={sumarMeses(mes, 1)}
        etiqueta={formatPeriodo(mes)} extra={estado ? `&estado=${estado}` : ""} />

      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <Resumen etiqueta="Esperado" valor={formatMXN(resumen.esperado / 100)} />
        <Resumen etiqueta="Cobrado" valor={formatMXN(resumen.cobrado / 100)} />
        <Resumen etiqueta="Por cobrar" valor={formatMXN(resumen.porCobrar / 100)} />
      </div>

      <Filtros base="/admin/cobranza" param="estado" actual={estado} extra={extraMes}
        opciones={(Object.keys(ETIQUETA_CARGO) as EstadoCargo[]).map((v) => ({ valor: v, etiqueta: `${ETIQUETA_CARGO[v]} (${resumen.porEstado[v]})` }))} />

      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la cobranza.</p> : null}
      {!error && todos.length === 0 ? (
        <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">
          No hay cargos para {formatPeriodo(mes)}. Se generan automáticamente el día 1 de cada mes para los contratos activos.
        </p>
      ) : filas.length === 0 ? (
        <p className="py-6 text-center text-stone-500">Sin cargos con ese filtro.</p>
      ) : (
        <Lista>
          {filas.map((c) => {
            const u = c.contratos?.unidades;
            const saldo = saldoCentavos(c);
            const atraso = diasAtraso(c.vence, hoy);
            return (
              <ItemLista key={c.id} href={`/admin/cobranza/${c.id}`}
                titulo={`${un(u?.propiedades)?.nombre ?? "—"} · ${u?.identificador ?? "—"}`}
                subtitulo={`${un(c.contratos?.inquilinos)?.nombre ?? "—"} · vence ${formatFecha(c.vence)}`}
                derecha={
                  <div className="space-y-1">
                    <div className="font-medium">{c.estado === "pagado" ? formatMXN(Number(c.monto)) : formatMXN(saldo / 100)}</div>
                    <Insignia tono={TONO_CARGO[c.estado]}>
                      {c.estado === "vencido" ? `Vencido · ${atraso} d` : ETIQUETA_CARGO[c.estado]}
                    </Insignia>
                  </div>} />
            );
          })}
        </Lista>
      )}
    </div>
  );
}

function Resumen({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white px-2 py-3">
      <div className="text-xs text-stone-500">{etiqueta}</div>
      <div className="mt-0.5 text-sm font-semibold sm:text-base">{valor}</div>
    </div>
  );
}
