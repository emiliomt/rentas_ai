import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Flash, Insignia } from "@/components/crud/ui";
import { diasAtraso, pagadoCentavos, saldoCentavos, type CargoBase } from "@/domain/cobranza";
import { urlFirmada } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { capitalizar, formatFecha, formatPeriodo, hoyMx } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { actualizarCargo, eliminarCargo, eliminarPago, registrarComprobante, registrarPago } from "../actions";
import type { Campo } from "@/components/crud/tipos";
import { camposComprobante, camposPago, ETIQUETA_CARGO, ETIQUETA_METODO, TONO_CARGO } from "../campos";

export const metadata = { title: "Cargo" };

type Pago = { id: string; monto: number; fecha: string; metodo: string; comprobante_path: string | null; liquidacion_id: string | null };
type Fila = Omit<CargoBase, "pagos"> & {
  periodo: string; contrato_id: string; recordatorios_enviados: number; pagos: Pago[];
  contratos: {
    unidad_id: string;
    unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
    inquilinos: { nombre: string; telefono: string | null } | { nombre: string; telefono: string | null }[] | null;
  } | null;
};

export default async function CargoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> }) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("cargos")
    .select("id, periodo, monto, vence, estado, contrato_id, recordatorios_enviados, pagos(id, monto, fecha, metodo, comprobante_path, liquidacion_id), contratos(unidad_id, unidades(identificador, propiedades(nombre)), inquilinos(nombre, telefono))")
    .eq("id", id).maybeSingle();
  if (!data) notFound();
  const c = data as unknown as Fila;

  const hoy = hoyMx();
  const saldo = saldoCentavos(c);
  const pagos = [...c.pagos].sort((a, b) => b.fecha.localeCompare(a.fecha));
  const urls = await Promise.all(pagos.map((p) => urlFirmada(supabase, "comprobantes", p.comprobante_path)));
  const u = c.contratos?.unidades;
  const inquilino = un(c.contratos?.inquilinos);
  const { data: porVerificar } = await supabase.from("pagos_pendientes").select("id, monto, fecha, metodo, nota")
    .eq("cargo_id", id).eq("tipo", "comprobante").eq("estado", "pendiente").order("created_at");

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={`${un(u?.propiedades)?.nombre ?? "—"} · ${u?.identificador ?? "—"}`} volverHref={`/admin/cobranza?mes=${c.periodo.slice(0, 7)}`} />
      <Flash clave={ok} mensajes={{ pago: "Pago registrado.", "pago-eliminado": "Pago eliminado.", comprobante: "Comprobante registrado: queda por verificar en Cobranza → Por verificar." }} />

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{inquilino?.nombre ?? "—"}</p>
            {inquilino?.telefono ? <p className="text-sm text-stone-500">{inquilino.telefono}</p> : null}
          </div>
          <Insignia tono={TONO_CARGO[c.estado]}>{ETIQUETA_CARGO[c.estado]}</Insignia>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-stone-500">Periodo</dt><dd className="text-right">{capitalizar(formatPeriodo(c.periodo))}</dd>
          <dt className="text-stone-500">Vence</dt><dd className="text-right">{formatFecha(c.vence)}{c.estado === "vencido" ? ` · ${diasAtraso(c.vence, hoy)} d de atraso` : ""}</dd>
          <dt className="text-stone-500">Monto</dt><dd className="text-right">{formatMXN(Number(c.monto))}</dd>
          <dt className="text-stone-500">Pagado</dt><dd className="text-right">{formatMXN(pagadoCentavos(c) / 100)}</dd>
          <dt className="text-stone-500">Recordatorios enviados</dt><dd className="text-right">{c.recordatorios_enviados ?? 0}</dd>
          <dt className="font-medium">Saldo</dt><dd className="text-right text-base font-semibold">{formatMXN(saldo / 100)}</dd>
        </dl>
        <Link href={`/admin/contratos/${c.contrato_id}`} className="mt-3 inline-block text-sm text-anzu-700 underline">Ver contrato</Link>
      </section>

      <section className="mt-6">
        <h2 className="mb-3 font-semibold">Pagos</h2>
        {pagos.length === 0 ? <p className="text-sm text-stone-500">Sin pagos registrados.</p> : (
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {pagos.map((p, i) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-medium">{formatMXN(p.monto)} <span className="text-sm font-normal text-stone-500">· {ETIQUETA_METODO[p.metodo] ?? p.metodo}</span></p>
                  <p className="text-sm text-stone-500">
                    {formatFecha(p.fecha)}
                    {urls[i] ? <> · <a href={urls[i]!} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">comprobante</a></> : " · sin comprobante"}
                  </p>
                </div>
                {p.liquidacion_id ? <Insignia>Liquidado</Insignia> : (
                  <BotonEliminar accion={eliminarPago.bind(null, c.id, p.id)} etiqueta="Quitar" confirmar="¿Eliminar este pago? El cargo volverá a mostrar el saldo." />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {porVerificar && porVerificar.length > 0 ? (
        <section className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="font-semibold text-amber-900">Por verificar</h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-900">
            {porVerificar.map((p) => <li key={p.id}>{formatMXN(Number(p.monto))} · {ETIQUETA_METODO[p.metodo] ?? p.metodo} · {formatFecha(p.fecha)}{p.nota ? ` · ${p.nota}` : ""}</li>)}
          </ul>
          <Link href="/admin/cobranza/pendientes" className="mt-2 inline-block text-sm text-anzu-700 underline">Confirmar o rechazar</Link>
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-3 font-semibold">Registrar pago</h2>
        {saldo <= 0 ? <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">Este cargo está pagado por completo.</p> : (
          <FormularioCrud campos={camposPago(hoy)} guardar="Registrar pago" cancelarHref={`/admin/cobranza?mes=${c.periodo.slice(0, 7)}`}
            valores={{ monto: (saldo / 100).toFixed(2), fecha: hoy, metodo: "spei" }}
            accion={registrarPago.bind(null, c.id)} />
        )}
      </section>

      {saldo > 0 ? (
        <section className="mt-8">
          <h2 className="mb-1 font-semibold">Registrar comprobante para verificar</h2>
          <p className="mb-3 text-sm text-stone-600">Para un comprobante de efectivo o una foto de transferencia: no cambia el cargo hasta que alguien lo confirme.</p>
          <FormularioCrud campos={camposComprobante(hoy)} guardar="Enviar a verificación" cancelarHref={`/admin/cobranza?mes=${c.periodo.slice(0, 7)}`}
            valores={{ monto: (saldo / 100).toFixed(2), fecha: hoy, metodo: "efectivo" }} prefijoId="comp"
            accion={registrarComprobante.bind(null, c.id)} />
        </section>
      ) : null}

      <section className="mt-10 border-t border-stone-200 pt-6">
        <h2 className="mb-1 font-semibold">Ajustar cargo</h2>
        <p className="mb-3 text-sm text-stone-600">Para un prorrateo o un descuento acordado. El monto no puede quedar por debajo de lo ya pagado.</p>
        <FormularioCrud campos={CAMPOS_CARGO} valores={{ monto: Number(c.monto).toFixed(2), vence: c.vence }}
          prefijoId="ajuste" accion={actualizarCargo.bind(null, c.id)} guardar="Guardar ajuste" cancelarHref={`/admin/cobranza?mes=${c.periodo.slice(0, 7)}`} />
        {pagos.length === 0 ? (
          <div className="mt-6"><BotonEliminar accion={eliminarCargo.bind(null, c.id, c.periodo)} etiqueta="Eliminar cargo" confirmar="¿Eliminar este cargo? Se puede volver a generar con «Generar cargos»." /></div>
        ) : null}
      </section>
    </div>
  );
}

const CAMPOS_CARGO: Campo[] = [
  { nombre: "monto", etiqueta: "Monto (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
  { nombre: "vence", etiqueta: "Vence", tipo: "date", requerido: true, mitad: true },
];
