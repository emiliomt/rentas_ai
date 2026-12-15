import { etiquetaComision } from "@/domain/comision";
import { Encabezado, Insignia, SelectorMes } from "@/components/crud/ui";
import { capitalizar, formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import type { LiquidacionFila } from "@/lib/liquidaciones";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { generarLiquidacion } from "./actions";

export const metadata = { title: "Liquidaciones" };

const ERRORES: Record<string, string> = {
  "sin-movimientos": "Ese propietario no tiene cobros ni gastos pendientes de liquidar en ese periodo.",
  pagada: "La liquidación de ese periodo ya está pagada.",
  periodo: "Periodo no válido.",
  "no-existe": "El propietario ya no existe.",
  db: "No se pudo calcular la liquidación. Intenta de nuevo.",
  orden: "Ese propietario tiene una liquidación anterior sin cerrar. Ciérrala primero para que los saldos se arrastren bien.",
};

export default async function LiquidacionesPage({ searchParams }: { searchParams: Promise<{ mes?: string; err?: string; p?: string }> }) {
  const sp = await searchParams;
  const actual = primerDiaMes(hoyMx());
  // Por defecto, el mes anterior: es el que ya cerró y se liquida.
  const mes = (() => { const m = mesDeParametro(sp.mes); return m && m <= actual ? m : sumarMeses(actual, -1); })();

  const supabase = await createClient();
  const [{ data: props, error }, { data: liqs }] = await Promise.all([
    supabase.from("propietarios").select("id, nombre, comision_pct, tipo_comision, comision_valor, comision_tope").order("nombre"),
    supabase.from("liquidaciones").select("*").eq("periodo", mes),
  ]);
  const porProp = new Map(((liqs ?? []) as unknown as LiquidacionFila[]).map((l) => [l.propietario_id, l]));
  const filas = (props ?? []) as { id: string; nombre: string; comision_pct: number; tipo_comision?: string; comision_valor?: number; comision_tope?: number | null }[];
  const borradores = [...porProp.values()].filter((l) => l.estado === "borrador").length;

  return (
    <div className="max-w-3xl">
      <Encabezado titulo="Liquidaciones" />
      <SelectorMes base="/admin/liquidaciones" mes={mes} anterior={sumarMeses(mes, -1)} siguiente={sumarMeses(mes, 1)} etiqueta={formatPeriodo(mes)} />
      {mes === actual ? <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Es el mes en curso: se liquidará solo lo cobrado hasta hoy.</p> : null}
      {sp.err && ERRORES[sp.err] ? (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {ERRORES[sp.err]}{sp.err === "orden" && sp.p && /^\d{4}-\d{2}$/.test(sp.p) ? <> <Link href={`/admin/liquidaciones?mes=${sp.p}`} className="underline">Ir a {sp.p}</Link></> : null}
        </p>
      ) : null}
      {error ? <p role="alert" className="text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {borradores ? <p className="mb-4 text-sm text-stone-600">{borradores} borrador(es) por revisar y marcar como pagado(s) en {capitalizar(formatPeriodo(mes))}.</p> : null}

      <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
        {filas.map((p) => {
          const l = porProp.get(p.id);
          return (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{p.nombre}</p>
                <p className="text-sm text-stone-500">Comisión {etiquetaComision({ tipo: p.tipo_comision, valor: p.comision_valor ?? p.comision_pct, tope: p.comision_tope })}</p>
              </div>
              {l ? (
                <Link href={`/admin/liquidaciones/${l.id}`} className="shrink-0 space-y-1 text-right text-sm">
                  <div className="font-medium">{formatMXN(l.neto)}</div>
                  <Insignia tono={l.estado === "pagada" ? "verde" : "ambar"}>{l.estado === "pagada" ? `Pagada ${formatFecha(l.fecha_pago!)}` : "Borrador"}</Insignia>
                </Link>
              ) : (
                <form action={generarLiquidacion.bind(null, p.id, mes.slice(0, 7))} className="shrink-0">
                  <button className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Generar</button>
                </form>
              )}
            </li>
          );
        })}
        {filas.length === 0 ? <li className="px-4 py-6 text-center text-stone-500">Aún no hay propietarios.</li> : null}
      </ul>
    </div>
  );
}
