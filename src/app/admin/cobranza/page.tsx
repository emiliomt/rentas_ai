import Link from "next/link";
import { Encabezado, Filtros, Flash, Insignia, ItemLista, Lista, SelectorMes } from "@/components/crud/ui";
import { diasAtraso, resumenMes, saldoCentavos, type CargoBase, type EstadoCargo } from "@/domain/cobranza";
import { un } from "@/lib/consultas";
import { formatFecha, formatPeriodo, hoyMx, mesDeParametro, primerDiaMes, sumarMeses } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { generarCargosDelMes } from "./actions";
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

export default async function CobranzaPage({ searchParams }: { searchParams: Promise<{ mes?: string; estado?: string; ok?: string; n?: string; e?: string; o?: string; err?: string }> }) {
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
  // Pendientes de verificar/conciliar (si la migración 14 falta, la lista simplemente no muestra el aviso).
  const { data: pend } = await supabase.from("pagos_pendientes").select("tipo, cargo_id").eq("estado", "pendiente");
  const porVerificarIds = new Set((pend ?? []).filter((p) => p.tipo === "comprobante" && p.cargo_id).map((p) => p.cargo_id as string));
  const nVerificar = (pend ?? []).filter((p) => p.tipo === "comprobante").length;
  const nConciliar = (pend ?? []).filter((p) => p.tipo !== "comprobante").length;
  const resumen = resumenMes(todos);
  const filas = todos
    .filter((c) => !estado || c.estado === estado)
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.vence.localeCompare(b.vence));
  const extraMes = `&mes=${mes.slice(0, 7)}`;
  const puedeGenerar = mes <= primerDiaMes(hoy); // no se generan cargos de meses futuros
  const n = (v?: string) => Math.max(0, Math.min(9999, Number.parseInt(v ?? "0", 10) || 0));
  const mensajeGenerar = sp.ok === "generados"
    ? `${n(sp.n) === 0 ? "No hubo cargos nuevos" : `Se crearon ${n(sp.n)} cargo(s)`}${n(sp.e) ? `; ${n(sp.e)} ya existía(n)` : ""}${n(sp.o) ? `; ${n(sp.o)} contrato(s) sin cargo este mes por su vigencia` : ""}.`
    : undefined;

  return (
    <div>
      <Encabezado titulo="Cobranza" accionHref="/admin/cobranza/simulador" accionEtiqueta="Simular depósito" />
      <Flash clave={mensajeGenerar ? "g" : undefined} mensajes={{ g: mensajeGenerar ?? "" }} />
      {sp.err === "generar" ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No se pudieron generar los cargos. Intenta de nuevo.</p> : null}
      {nVerificar + nConciliar > 0 ? (
        <Link href="/admin/cobranza/pendientes" data-testid="aviso-pendientes" className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            {nVerificar > 0 ? `${nVerificar} comprobante(s) por verificar` : ""}{nVerificar > 0 && nConciliar > 0 ? " · " : ""}{nConciliar > 0 ? `${nConciliar} pago(s) por conciliar` : ""}
          </span>
          <span className="font-medium underline">Revisar</span>
        </Link>
      ) : null}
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
          {puedeGenerar ? (
            <form action={generarCargosDelMes.bind(null, mes.slice(0, 7))} className="mt-3">
              <button className="rounded-lg bg-anzu-600 px-4 py-2.5 text-sm font-medium text-white">Generar cargos de {formatPeriodo(mes)}</button>
            </form>
          ) : null}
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
                    {porVerificarIds.has(c.id) ? <div><Insignia tono="ambar">Por verificar</Insignia></div> : null}
                  </div>} />
            );
          })}
        </Lista>
      )}
      {puedeGenerar && todos.length > 0 ? (
        <form action={generarCargosDelMes.bind(null, mes.slice(0, 7))} className="mt-4 text-sm text-stone-500">
          ¿Diste de alta un contrato después del día 1? <button className="text-anzu-700 underline">Generar cargos faltantes de este mes</button>
        </form>
      ) : null}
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
