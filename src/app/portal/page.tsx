import Link from "next/link";
import { Insignia } from "@/components/crud/ui";
import { porVencer, resumenMes, saldoCentavos, type CargoBase } from "@/domain/cobranza";
import { requirePropietario } from "@/lib/auth";
import { un } from "@/lib/consultas";
import { capitalizar, diasEntre, formatFecha, formatPeriodo, hoyMx, primerDiaMes } from "@/lib/dates";
import { ETIQUETA_CARGO, ETIQUETA_ESTADO_UNIDAD, TONO_CARGO, TONO_ESTADO_UNIDAD } from "@/lib/etiquetas";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Mis unidades" };

type Rel<T> = T | T[] | null;
type UnidadFila = { id: string; identificador: string; estado: string; propiedades: Rel<{ nombre: string; ciudad: string }> };
type ContratoFila = { id: string; unidad_id: string; inquilino_nombre: string; renta_mensual: number; dia_pago: number; fecha_fin: string; estado: string };
type CargoFila = CargoBase & { contrato_id: string };

export default async function PortalHome() {
  const sesion = await requirePropietario();
  const hoy = hoyMx();
  const mes = primerDiaMes(hoy);
  const supabase = await createClient(); // sesión del propietario: RLS limita todo a lo suyo

  const [unidadesRes, contratosRes, cargosRes, liqRes, incRes] = await Promise.all([
    supabase.from("unidades").select("id, identificador, estado, propiedades(nombre, ciudad)"),
    supabase.from("portal_contratos").select("id, unidad_id, inquilino_nombre, renta_mensual, dia_pago, fecha_fin, estado").eq("estado", "activo"),
    supabase.from("cargos").select("id, contrato_id, monto, vence, estado, pagos(monto)").eq("periodo", mes),
    supabase.from("liquidaciones").select("id, periodo, neto, fecha_pago").order("periodo", { ascending: false }).limit(1),
    supabase.from("incidencias").select("id", { count: "exact", head: true }).in("estado", ["abierta", "en_proceso"]),
  ]);
  const hayError = [unidadesRes, contratosRes, cargosRes, liqRes].some((r) => r.error);

  const unidades = (unidadesRes.data ?? []) as unknown as UnidadFila[];
  const contratos = (contratosRes.data ?? []) as unknown as ContratoFila[];
  const cargos = (cargosRes.data ?? []) as unknown as CargoFila[];
  const ultima = ((liqRes.data ?? []) as unknown as { id: string; periodo: string; neto: number; fecha_pago: string }[])[0];
  const resumen = resumenMes(cargos);
  const contratoDe = new Map(contratos.map((c) => [c.unidad_id, c]));
  const cargoDe = new Map(cargos.map((c) => [c.contrato_id, c]));
  const porVencerIds = new Set(porVencer(contratos, hoy, 60).map((c) => c.id));

  // Agrupa por propiedad
  const grupos = new Map<string, UnidadFila[]>();
  for (const u of unidades) {
    const nombre = un(u.propiedades)?.nombre ?? "—";
    grupos.set(nombre, [...(grupos.get(nombre) ?? []), u]);
  }
  const ordenados = [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b, "es"));

  return (
    <div className="max-w-3xl">
      <h1 className="text-xl font-semibold">Hola, {sesion.nombre}</h1>
      <p className="text-sm text-stone-500">{capitalizar(formatPeriodo(mes))}</p>
      {hayError ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No pudimos cargar todos tus datos. Recarga la página.</p> : null}

      <section aria-label="Resumen" className="mt-4 grid grid-cols-2 gap-3">
        <Link href="/portal/pagos" className="rounded-xl border border-stone-200 bg-white p-3">
          <div className="text-xs text-stone-500">Cobrado este mes</div>
          <div className="text-lg font-semibold">{formatMXN(resumen.cobrado / 100)}</div>
          <div className="text-xs text-stone-600">de {formatMXN(resumen.esperado / 100)} esperados</div>
        </Link>
        <Link href="/portal/liquidaciones" className="rounded-xl border border-stone-200 bg-white p-3">
          <div className="text-xs text-stone-500">Última liquidación</div>
          {ultima ? (
            <>
              <div className="text-lg font-semibold">{formatMXN(ultima.neto)}</div>
              <div className="text-xs text-stone-600">{capitalizar(formatPeriodo(ultima.periodo))} · pagada {formatFecha(ultima.fecha_pago)}</div>
            </>
          ) : <div className="mt-1 text-sm text-stone-600">Aún no hay liquidaciones pagadas.</div>}
        </Link>
      </section>
      {incRes.count ? (
        <Link href="/portal/incidencias" className="mt-3 block rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Tienes {incRes.count} incidencia(s) abierta(s) en tus unidades. Ver detalle →
        </Link>
      ) : null}

      {ordenados.length === 0 ? <p className="mt-6 text-stone-600">Aún no tienes unidades registradas.</p> : null}
      {ordenados.map(([propiedad, lista]) => (
        <section key={propiedad} className="mt-6" aria-label={propiedad}>
          <h2 className="mb-2 font-semibold">{propiedad}</h2>
          <ul className="space-y-3">
            {lista.sort((a, b) => a.identificador.localeCompare(b.identificador, "es", { numeric: true })).map((u) => {
              const c = contratoDe.get(u.id);
              const cargo = c ? cargoDe.get(c.id) : undefined;
              return (
                <li key={u.id} className="rounded-xl border border-stone-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium">{u.identificador}</span>
                    <Insignia tono={TONO_ESTADO_UNIDAD[u.estado]}>{ETIQUETA_ESTADO_UNIDAD[u.estado] ?? u.estado}</Insignia>
                  </div>
                  {c ? (
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                      <dt className="text-stone-500">Inquilino</dt><dd className="text-right">{c.inquilino_nombre}</dd>
                      <dt className="text-stone-500">Renta mensual</dt><dd className="text-right">{formatMXN(c.renta_mensual)}</dd>
                      <dt className="text-stone-500">Contrato hasta</dt>
                      <dd className="text-right">{formatFecha(c.fecha_fin)}{porVencerIds.has(c.id) ? <> <Insignia tono="ambar">{diasEntre(hoy, c.fecha_fin)} d</Insignia></> : null}</dd>
                      <dt className="text-stone-500">Cobro del mes</dt>
                      <dd className="text-right">
                        {cargo ? <Insignia tono={TONO_CARGO[cargo.estado]}>{ETIQUETA_CARGO[cargo.estado]}{cargo.estado !== "pagado" && saldoCentavos(cargo) > 0 ? ` · ${formatMXN(saldoCentavos(cargo) / 100)}` : ""}</Insignia> : <span className="text-stone-500">Sin cargo</span>}
                      </dd>
                    </dl>
                  ) : (
                    <p className="mt-2 text-sm text-stone-500">{u.estado === "mantenimiento" ? "En mantenimiento: sin renta por ahora." : u.estado === "en_colocacion" ? "En colocación: buscando inquilino." : "Sin contrato activo."}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
