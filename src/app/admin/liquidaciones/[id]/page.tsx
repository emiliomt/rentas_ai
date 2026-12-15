import { etiquetaDeLiquidacion } from "@/domain/comision";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Aviso, Encabezado, Flash, Insignia } from "@/components/crud/ui";
import { capitalizar, formatFecha, formatPeriodo, hoyMx } from "@/lib/dates";
import { mensajeDeposito } from "@/domain/mensajes";
import { BotonCopiar } from "../../recordatorios/copiar";
import { crearEnlaceEstadoCuenta, secretoEnlaces } from "@/lib/enlaces";
import { cargarEstadoCuenta } from "@/lib/liquidaciones";
import { origenPublico } from "@/lib/url";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { CATEGORIAS } from "../../gastos/campos";
import { ETIQUETA_METODO } from "../../cobranza/campos";
import { eliminarBorrador, encolarDeposito, marcarPagada, recalcularLiquidacion } from "../actions";

export const metadata = { title: "Liquidación" };

const ERRORES: Record<string, string> = {
  "sin-movimientos": "Ya no hay movimientos que liquidar.", pagada: "Esta liquidación ya está pagada.", db: "No se pudo recalcular. Intenta de nuevo.",
  orden: "Hay una liquidación anterior sin cerrar. Ciérrala primero.",
  mensaje: "No se pudo crear el borrador del mensaje.", "sin-telefono": "El propietario no tiene un teléfono válido: agrégalo en su ficha.",
};

export default async function LiquidacionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const ec = await cargarEstadoCuenta(supabase, id);
  if (!ec) notFound();
  const { liquidacion: l, propietario, pagos, gastos, desactualizada } = ec;
  const pagada = l.estado === "pagada";
  const hoy = hoyMx();
  const neto = Number(l.neto);
  const secreto = secretoEnlaces();
  const mensajeDep = pagada && neto > 0 && secreto
    ? mensajeDeposito({ monto: l.monto_transferido ?? neto, periodo: l.periodo, enlace: `${await origenPublico()}/api/estado-cuenta/${crearEnlaceEstadoCuenta(secreto, l.id)}` })
    : null;

  return (
    <div className="max-w-3xl">
      <Encabezado titulo={propietario.nombre} volverHref={`/admin/liquidaciones?mes=${l.periodo.slice(0, 7)}`} />
      <Flash clave={sp.ok} mensajes={{ generada: "Liquidación calculada.", recalculada: "Liquidación recalculada.", pagada: "Liquidación marcada como pagada." }} />
      {sp.err && ERRORES[sp.err] ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{ERRORES[sp.err]}</p> : null}

      <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <span className="font-medium">{capitalizar(formatPeriodo(l.periodo))}</span>
        <Insignia tono={pagada ? "verde" : "ambar"}>{pagada ? "Pagada" : "Borrador"}</Insignia>
        {pagada ? <span>el {formatFecha(l.fecha_pago!)}</span> : null}
      </p>
      {pagada ? (
        <p className="mb-4 text-sm text-stone-600" data-testid="datos-pago">
          Transferido: <strong>{l.monto_transferido != null ? formatMXN(l.monto_transferido) : "—"}</strong> · Referencia: <strong>{l.referencia_pago ?? "—"}</strong>
        </p>
      ) : null}

      {desactualizada ? (
        <Aviso>Hay movimientos nuevos o cambios desde el último cálculo. Recalcula antes de marcarla como pagada.</Aviso>
      ) : null}

      <section className="rounded-xl border border-stone-200 bg-white p-4" aria-label="Resumen">
        <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm">
          <dt>Rentas cobradas</dt><dd className="text-right">{formatMXN(l.rentas_cobradas)}</dd>
          <dt>Comisión ({etiquetaDeLiquidacion(l)})</dt><dd className="text-right">− {formatMXN(l.comision)}</dd>
          <dt>Gastos atribuibles</dt><dd className="text-right">− {formatMXN(l.gastos)}</dd>
          {Number(l.saldo_anterior) !== 0 ? <><dt>Saldo anterior</dt><dd className="text-right">{formatMXN(l.saldo_anterior)}</dd></> : null}
          <dt className="border-t border-stone-200 pt-2 text-base font-semibold">{neto < 0 ? "Saldo a cargo del propietario" : "Neto a pagar"}</dt>
          <dd className="border-t border-stone-200 pt-2 text-right text-lg font-semibold" data-testid="neto">{formatMXN(neto)}</dd>
        </dl>
        {neto < 0 ? <p className="mt-2 text-xs text-stone-500">No hay pago que dispersar: este saldo se descuenta en la siguiente liquidación.</p> : null}
        {propietario.clabe && !pagada && neto > 0 ? <p className="mt-2 text-xs text-stone-500">Dispersar a la CLABE terminación {propietario.clabe.slice(-4)}.</p> : null}
        {!propietario.clabe && neto > 0 ? <p className="mt-2 text-xs text-amber-800">El propietario no tiene CLABE registrada.</p> : null}
      </section>

      <p className="mt-3 flex flex-wrap gap-3 text-sm">
        <a href={`/api/liquidaciones/${id}/pdf`} className="rounded-lg border border-stone-300 bg-white px-4 py-2 font-medium">Descargar estado de cuenta (PDF)</a>
        {!pagada ? (
          <form action={recalcularLiquidacion.bind(null, id)}>
            <button className={`rounded-lg border px-4 py-2 font-medium ${desactualizada ? "border-anzu-600 bg-anzu-600 text-white" : "border-stone-300 bg-white"}`}>Recalcular</button>
          </form>
        ) : null}
      </p>

      {pagada && neto > 0 ? (
        <section className="mt-6 rounded-xl border border-stone-200 bg-white p-4" aria-label="Mensaje al propietario">
          <h2 className="mb-1 font-semibold">Mensaje al propietario</h2>
          {mensajeDep ? (
            <>
              <textarea readOnly value={mensajeDep} rows={3} data-testid="mensaje-deposito" className="mb-2 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm" />
              <div className="flex flex-wrap items-center gap-2">
                <form action={encolarDeposito.bind(null, id)}><button className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Enviar a la bandeja</button></form>
                <BotonCopiar texto={mensajeDep} />
              </div>
              <p className="mt-2 text-xs text-stone-500">«Enviar a la bandeja» lo deja como borrador en Mensajes; tú lo apruebas. El enlace al PDF abre sin iniciar sesión y vence en 30 días.</p>
            </>
          ) : <Aviso>Para generar el enlace firmado al PDF define LINK_SIGNING_SECRET (mínimo 16 caracteres) en Railway.</Aviso>}
        </section>
      ) : null}

      <Detalle titulo={`Rentas cobradas (${pagos.length})`} vacio="Sin cobros en este corte.">
        {pagos.map((p) => (
          <li key={p.pago_id} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
            <span className="min-w-0"><span className="block truncate">{p.propiedad} · {p.unidad}</span>
              <span className="block text-xs text-stone-500">{formatFecha(p.fecha)} · renta de {formatPeriodo(p.periodo_cargo)} · {ETIQUETA_METODO[p.metodo] ?? p.metodo}</span></span>
            <span className="shrink-0">{formatMXN(p.monto)}</span>
          </li>
        ))}
      </Detalle>
      <Detalle titulo={`Gastos atribuibles (${gastos.length})`} vacio="Sin gastos atribuibles en este corte.">
        {gastos.map((g) => (
          <li key={g.gasto_id} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
            <span className="min-w-0"><span className="block truncate">{g.concepto}</span>
              <span className="block text-xs text-stone-500">{formatFecha(g.fecha)} · {g.propiedad} · {g.unidad} · {CATEGORIAS[g.categoria] ?? g.categoria}{g.proveedor ? ` · ${g.proveedor}` : ""}</span></span>
            <span className="shrink-0">{formatMXN(g.monto)}</span>
          </li>
        ))}
      </Detalle>

      {!pagada ? (
        <>
          <section className="mt-8 rounded-xl border border-stone-200 bg-white p-4">
            <h2 className="mb-1 font-semibold">{neto > 0 ? "Marcar como pagada" : "Cerrar liquidación"}</h2>
            <p className="mb-3 text-sm text-stone-600">
              Congela los cobros y gastos incluidos: ya no se podrán editar ni borrar.
              {neto > 0 ? " Registra la fecha, el monto transferido y la referencia de la transferencia." : " No hay pago; se registra la fecha de cierre."}
            </p>
            <FormularioCrud campos={[
              { nombre: "fecha_pago", etiqueta: neto > 0 ? "Fecha de pago" : "Fecha de cierre", tipo: "date", requerido: true, max: hoy },
              ...(neto > 0 ? [
                { nombre: "monto_transferido", etiqueta: "Monto transferido (MXN)", tipo: "number" as const, requerido: true, paso: "0.01", min: "0", inputMode: "decimal" as const, ayuda: "Debe coincidir con el neto." },
                { nombre: "referencia_pago", etiqueta: "Referencia (clave de rastreo o folio)", tipo: "text" as const, requerido: true },
              ] : []),
            ]}
              valores={{ fecha_pago: hoy, monto_transferido: neto > 0 ? String(neto) : "" }} accion={marcarPagada.bind(null, id)} guardar={neto > 0 ? "Marcar como pagada" : "Cerrar liquidación"}
              cancelarHref={`/admin/liquidaciones?mes=${l.periodo.slice(0, 7)}`} />
          </section>
          <div className="mt-8 border-t border-stone-200 pt-6">
            <BotonEliminar accion={eliminarBorrador.bind(null, id)} etiqueta="Eliminar borrador" confirmar="¿Eliminar este borrador? Podrás generarlo de nuevo." />
          </div>
        </>
      ) : null}
    </div>
  );
}

function Detalle({ titulo, vacio, children }: { titulo: string; vacio: string; children: React.ReactNode[] }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 font-semibold">{titulo}</h2>
      {children.length === 0 ? <p className="text-sm text-stone-500">{vacio}</p> : (
        <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">{children}</ul>
      )}
    </section>
  );
}
