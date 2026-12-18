import { Insignia, SelectorMes } from "@/components/crud/ui";
import { requirePropietario } from "@/lib/auth";
import { urlFirmada } from "@/lib/archivos";
import { finDeMes, formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import { CATEGORIAS } from "@/lib/etiquetas";
import { aCentavos, formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { decidirGastoPortal } from "./actions";

export const metadata = { title: "Gastos" };

type Fila = {
  gasto_id: string; fecha: string; concepto: string; categoria: string; monto: number; proveedor: string | null; comprobante_path: string | null;
  cobrar_a_propietario: boolean; liquidacion_id: string | null; propiedad: string; unidad: string; aprobacion: string;
};

const PENDIENTE = "pendiente_aprobacion_propietario";

export default async function GastosPortalPage({ searchParams }: { searchParams: Promise<{ mes?: string; ok?: string; err?: string }> }) {
  const sp = await searchParams;
  const sesion = await requirePropietario();
  const mes = mesDeParametro(sp.mes) ?? primerDiaMes(hoyMx());
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_gastos_liquidables")
    .select("gasto_id, fecha, concepto, categoria, monto, proveedor, comprobante_path, cobrar_a_propietario, liquidacion_id, propiedad, unidad, aprobacion")
    .eq("propietario_id", sesion.propietarioId).gte("fecha", mes).lte("fecha", finDeMes(mes)).order("fecha", { ascending: false });
  const filas = (data ?? []) as unknown as Fila[];
  const urls = await Promise.all(filas.map((g) => urlFirmada(supabase, "comprobantes", g.comprobante_path)));
  const total = filas.reduce((s, g) => s + aCentavos(g.monto), 0);
  // Un gasto pendiente de tu aprobación todavía no se descuenta: no cuenta en «A tu cargo» hasta que lo apruebes.
  const descontado = filas.filter((g) => g.cobrar_a_propietario && g.aprobacion !== PENDIENTE).reduce((s, g) => s + aCentavos(g.monto), 0);

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-semibold">Gastos de tus propiedades</h1>
      <SelectorMes base="/portal/gastos" mes={mes} anterior={sumarMeses(mes, -1)} siguiente={sumarMeses(mes, 1)} etiqueta={formatPeriodo(mes)} />
      <div className="mb-4 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl border border-stone-200 bg-white px-2 py-3"><div className="text-xs text-stone-500">Gastos del mes</div><div className="font-semibold">{formatMXN(total / 100)}</div></div>
        <div className="rounded-xl border border-stone-200 bg-white px-2 py-3"><div className="text-xs text-stone-500">A tu cargo</div><div className="font-semibold">{formatMXN(descontado / 100)}</div></div>
      </div>
      {sp.ok ? <p role="status" className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok === "aprobado" ? "Aprobaste el gasto: se descontará en tu liquidación." : "Rechazaste el gasto: no se te cobrará."}</p> : null}
      {sp.err ? <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{sp.err === "1" ? "No se pudo registrar tu decisión. Intenta de nuevo." : sp.err}</p> : null}
      {error ? <p role="alert" className="mb-3 text-sm text-red-700">No pudimos cargar los gastos.</p> : null}
      {filas.length === 0 ? <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">Sin gastos en {formatPeriodo(mes)}.</p> : (
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
          {filas.map((g, i) => (
            <li key={g.gasto_id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-medium">{g.concepto}</span>
                  <span className="block text-sm text-stone-500">{formatFecha(g.fecha)} · {g.propiedad} · {g.unidad} · {CATEGORIAS[g.categoria] ?? g.categoria}{g.proveedor ? ` · ${g.proveedor}` : ""}</span>
                </span>
                <span className="shrink-0 space-y-1 text-right text-sm">
                  <span className="block font-medium">{formatMXN(g.monto)}</span>
                  {!g.cobrar_a_propietario ? <Insignia>Lo absorbe Anzu</Insignia>
                    : g.aprobacion === PENDIENTE ? <Insignia tono="ambar">Pendiente de tu aprobación</Insignia>
                    : g.liquidacion_id ? <Insignia tono="verde">Descontado en liquidación</Insignia> : <Insignia tono="azul">Se descontará</Insignia>}
                </span>
              </div>
              <p className="mt-1 text-sm">
                {urls[i] ? <a href={urls[i]!} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">Ver comprobante</a>
                  : <span className="text-stone-500">Sin comprobante</span>}
              </p>
              {g.cobrar_a_propietario && g.aprobacion === PENDIENTE ? (
                <form action={decidirGastoPortal.bind(null, g.gasto_id)} className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <input type="hidden" name="mes" value={mes} />
                  <p className="text-sm text-amber-900">Este gasto supera el monto que requiere tu autorización. Si lo apruebas se descontará de tu liquidación; si lo rechazas lo absorbe Anzu.</p>
                  <label className="block text-sm"><span className="sr-only">Comentario (opcional)</span>
                    <input name="nota" maxLength={500} placeholder="Comentario (opcional)" className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm" />
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" name="decision" value="aprobar" className="rounded-lg bg-anzu-600 px-4 py-2 text-sm font-medium text-white">Aprobar</button>
                    <button type="submit" name="decision" value="rechazar" className="rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium">Rechazar</button>
                  </div>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
