import { etiquetaDeLiquidacion } from "@/domain/comision";
import { Insignia } from "@/components/crud/ui";
import { requirePropietario } from "@/lib/auth";
import { capitalizar, formatFecha, formatPeriodo } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Liquidaciones" };

type Fila = {
  id: string; periodo: string; rentas_cobradas: number; comision_pct: number; comision_tipo?: string; comision_valor?: number | null; comision_tope?: number | null; comision: number; gastos: number;
  saldo_anterior: number; neto: number; fecha_pago: string;
};

export default async function LiquidacionesPortalPage() {
  const sesion = await requirePropietario();
  const supabase = await createClient(); // RLS: solo liquidaciones pagadas del propietario
  const { data, error } = await supabase.from("liquidaciones").select("*").eq("propietario_id", sesion.propietarioId).eq("estado", "pagada").order("periodo", { ascending: false });
  const filas = (data ?? []) as unknown as Fila[];

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-semibold">Liquidaciones</h1>
      <p className="mb-4 text-sm text-stone-600">Tu estado de cuenta de cada mes, listo para descargar en PDF.</p>
      {error ? <p role="alert" className="mb-3 text-sm text-red-700">No pudimos cargar tus liquidaciones.</p> : null}
      {filas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">Aún no hay liquidaciones pagadas.</p>
      ) : (
        <ul className="space-y-3">
          {filas.map((l) => {
            const neto = Number(l.neto);
            return (
              <li key={l.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold">{capitalizar(formatPeriodo(l.periodo))}</h2>
                  <Insignia tono="verde">{neto > 0 ? `Pagada ${formatFecha(l.fecha_pago)}` : `Cerrada ${formatFecha(l.fecha_pago)}`}</Insignia>
                </div>
                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
                  <dt className="text-stone-600">Rentas cobradas</dt><dd className="text-right">{formatMXN(l.rentas_cobradas)}</dd>
                  <dt className="text-stone-600">Comisión ({etiquetaDeLiquidacion(l)})</dt><dd className="text-right">− {formatMXN(l.comision)}</dd>
                  <dt className="text-stone-600">Gastos a tu cargo</dt><dd className="text-right">− {formatMXN(l.gastos)}</dd>
                  {Number(l.saldo_anterior) !== 0 ? <><dt className="text-stone-600">Saldo anterior</dt><dd className="text-right">{formatMXN(l.saldo_anterior)}</dd></> : null}
                  <dt className="border-t border-stone-200 pt-1 font-semibold">{neto < 0 ? "Saldo a tu cargo" : "Neto pagado"}</dt>
                  <dd className="border-t border-stone-200 pt-1 text-right font-semibold">{formatMXN(neto)}</dd>
                </dl>
                <a href={`/api/liquidaciones/${l.id}/pdf`} className="mt-3 inline-block rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium">Descargar PDF</a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
