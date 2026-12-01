import { Insignia, SelectorMes } from "@/components/crud/ui";
import { diasAtraso, pagadoCentavos, saldoCentavos, type CargoBase } from "@/domain/cobranza";
import { requirePropietario } from "@/lib/auth";
import { un } from "@/lib/consultas";
import { finDeMes, formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import { ETIQUETA_CARGO, ETIQUETA_METODO, TONO_CARGO } from "@/lib/etiquetas";
import { aCentavos, formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Pagos" };

type Rel<T> = T | T[] | null;
type CargoFila = CargoBase & { contrato_id: string; contratos: { unidades: { identificador: string; propiedades: Rel<{ nombre: string }> } | null } | null };
type PagoFila = { pago_id: string; fecha: string; monto: number; metodo: string; propiedad: string; unidad: string; periodo_cargo: string; liquidacion_id: string | null };

export default async function PagosPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const sesion = await requirePropietario();
  const hoy = hoyMx();
  const mes = mesDeParametro(sp.mes) ?? primerDiaMes(hoy);
  const supabase = await createClient();

  const [cargosRes, pagosRes, contratosRes] = await Promise.all([
    supabase.from("cargos").select("id, contrato_id, monto, vence, estado, pagos(monto), contratos(unidades(identificador, propiedades(nombre)))").eq("periodo", mes),
    supabase.from("v_pagos_liquidables").select("pago_id, fecha, monto, metodo, propiedad, unidad, periodo_cargo, liquidacion_id")
      .eq("propietario_id", sesion.propietarioId).gte("fecha", mes).lte("fecha", finDeMes(mes)).order("fecha", { ascending: false }),
    supabase.from("portal_contratos").select("id, inquilino_nombre"),
  ]);
  const cargos = ((cargosRes.data ?? []) as unknown as CargoFila[]).sort((a, b) => a.vence.localeCompare(b.vence));
  const pagos = (pagosRes.data ?? []) as unknown as PagoFila[];
  const inquilino = new Map(((contratosRes.data ?? []) as { id: string; inquilino_nombre: string }[]).map((c) => [c.id, c.inquilino_nombre]));
  const total = pagos.reduce((s, p) => s + aCentavos(p.monto), 0);
  const error = cargosRes.error || pagosRes.error;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-semibold">Pagos de tus inquilinos</h1>
      <SelectorMes base="/portal/pagos" mes={mes} anterior={sumarMeses(mes, -1)} siguiente={sumarMeses(mes, 1)} etiqueta={formatPeriodo(mes)} />
      {error ? <p role="alert" className="mb-3 text-sm text-red-700">No pudimos cargar la información.</p> : null}

      <h2 className="mb-2 font-semibold">Renta del mes</h2>
      {cargos.length === 0 ? <p className="mb-6 text-sm text-stone-500">No hay cargos de renta en este mes.</p> : (
        <ul className="mb-6 divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
          {cargos.map((c) => {
            const u = c.contratos?.unidades; const saldo = saldoCentavos(c);
            return (
              <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{un(u?.propiedades)?.nombre ?? "—"} · {u?.identificador ?? "—"}</span>
                  <span className="block truncate text-sm text-stone-500">{inquilino.get(c.contrato_id) ?? "—"} · vence {formatFecha(c.vence)}</span>
                </span>
                <span className="shrink-0 space-y-1 text-right text-sm">
                  <span className="block font-medium">{formatMXN(Number(c.monto))}</span>
                  <Insignia tono={TONO_CARGO[c.estado]}>{c.estado === "vencido" ? `Vencido · ${diasAtraso(c.vence, hoy)} d` : ETIQUETA_CARGO[c.estado]}</Insignia>
                  {c.estado === "parcial" || (c.estado === "vencido" && pagadoCentavos(c) > 0) ? <span className="block text-xs text-stone-500">Resta {formatMXN(saldo / 100)}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mb-2 flex items-baseline justify-between"><h2 className="font-semibold">Pagos recibidos</h2><span className="text-sm text-stone-600">Total {formatMXN(total / 100)}</span></div>
      {pagos.length === 0 ? <p className="text-sm text-stone-500">No se registraron pagos en este mes.</p> : (
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
          {pagos.map((p) => (
            <li key={p.pago_id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{p.propiedad} · {p.unidad}</span>
                <span className="block text-sm text-stone-500">{formatFecha(p.fecha)} · renta de {formatPeriodo(p.periodo_cargo)} · {ETIQUETA_METODO[p.metodo] ?? p.metodo}</span>
              </span>
              <span className="shrink-0 space-y-1 text-right text-sm">
                <span className="block font-medium">{formatMXN(p.monto)}</span>
                <Insignia tono={p.liquidacion_id ? "verde" : "gris"}>{p.liquidacion_id ? "Liquidado" : "Por liquidar"}</Insignia>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
