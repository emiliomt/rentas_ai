import Link from "next/link";
import { Insignia } from "@/components/crud/ui";
import { morosos, porVencer, resumenMes, type CargoBase } from "@/domain/cobranza";
import { requireAdmin } from "@/lib/auth";
import { un } from "@/lib/consultas";
import { capitalizar, diasEntre, formatFecha, formatPeriodo, hoyMx, primerDiaMes } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { ETIQUETA_PRIORIDAD, ORDEN_PRIORIDAD, TONO_PRIORIDAD } from "./incidencias/campos";

export const metadata = { title: "Resumen" };

type Rel<T> = T | T[] | null;
type Contexto = {
  unidades: { identificador: string; propiedades: Rel<{ nombre: string }> } | null;
  inquilinos: Rel<{ nombre: string }>;
};
type CargoMes = CargoBase;
type CargoVencido = CargoBase & { contrato_id: string; contratos: Contexto | null };
type ContratoFila = Contexto & { id: string; estado: string; fecha_fin: string; renta_mensual: number };
type IncidenciaFila = {
  id: string; descripcion: string; prioridad: string; fecha: string;
  unidades: { identificador: string; propiedades: Rel<{ nombre: string }> } | null;
};

const ETIQ = (c: { unidades: Contexto["unidades"] } | null) =>
  `${un(c?.unidades?.propiedades)?.nombre ?? "—"} · ${c?.unidades?.identificador ?? "—"}`;

export default async function AdminHome() {
  const sesion = await requireAdmin();
  const hoy = hoyMx();
  const mes = primerDiaMes(hoy);
  const supabase = await createClient();

  const [mesRes, vencidosRes, contratosRes, vaciasRes, incRes] = await Promise.all([
    supabase.from("cargos").select("id, monto, vence, estado, pagos(monto)").eq("periodo", mes),
    supabase.from("cargos")
      .select("id, monto, vence, estado, contrato_id, pagos(monto), contratos(unidades(identificador, propiedades(nombre)), inquilinos(nombre))")
      .eq("estado", "vencido"),
    supabase.from("contratos")
      .select("id, estado, fecha_fin, renta_mensual, unidades(identificador, propiedades(nombre)), inquilinos(nombre)")
      .eq("estado", "activo"),
    supabase.from("unidades").select("id, identificador, propiedades(nombre)").eq("estado", "vacia"),
    supabase.from("incidencias").select("id, descripcion, prioridad, fecha, unidades(identificador, propiedades(nombre))").in("estado", ["abierta", "en_proceso"]),
  ]);
  const hayError = [mesRes, vencidosRes, contratosRes, vaciasRes, incRes].some((r) => r.error);

  const resumen = resumenMes((mesRes.data ?? []) as unknown as CargoMes[]);
  const vencidos = ((vencidosRes.data ?? []) as unknown as CargoVencido[]).map((c) => ({ ...c, contratoId: c.contrato_id }));
  const lista = morosos(vencidos, hoy);
  const contextoDe = new Map(vencidos.map((c) => [c.contratoId, c.contratos]));
  const activos = (contratosRes.data ?? []) as unknown as ContratoFila[];
  // Primero los que ya pasaron su fecha de fin y siguen «activos» (hay que renovarlos o cerrarlos), luego los próximos 60 días.
  const yaVencidos = activos.filter((c) => c.fecha_fin < hoy).sort((a, b) => a.fecha_fin.localeCompare(b.fecha_fin));
  const vencen = [...yaVencidos, ...porVencer(activos, hoy, 60)];
  const vacias = (vaciasRes.data ?? []) as unknown as { id: string; identificador: string; propiedades: Rel<{ nombre: string }> }[];
  const incidencias = ((incRes.data ?? []) as unknown as IncidenciaFila[]).sort(
    (a, b) => (ORDEN_PRIORIDAD[a.prioridad] ?? 9) - (ORDEN_PRIORIDAD[b.prioridad] ?? 9) || a.fecha.localeCompare(b.fecha));
  const totalMora = lista.reduce((s, m) => s + m.saldo, 0);

  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-semibold">Hola, {sesion.nombre}</h1>
      <p className="text-sm text-stone-500">{capitalizar(formatPeriodo(mes))} · hoy {formatFecha(hoy)}</p>
      {hayError ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Algunos datos no se pudieron cargar. Recarga la página.</p> : null}

      {/* Rentas del mes */}
      <section aria-labelledby="h-mes" className="mt-5 rounded-xl border border-stone-200 bg-white p-4">
        <div className="flex items-baseline justify-between">
          <h2 id="h-mes" className="font-semibold">Rentas del mes</h2>
          <Link href="/admin/cobranza" className="text-sm text-anzu-700 underline">Ver cobranza</Link>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Kpi etiqueta="Esperado" valor={formatMXN(resumen.esperado / 100)} />
          <Kpi etiqueta="Cobrado" valor={formatMXN(resumen.cobrado / 100)} />
          <Kpi etiqueta="Por cobrar" valor={formatMXN(resumen.porCobrar / 100)} />
        </div>
        <div className="mt-3" role="progressbar" aria-valuenow={resumen.avance} aria-valuemin={0} aria-valuemax={100} aria-label="Cobrado del mes">
          <div className="h-2.5 overflow-hidden rounded-full bg-stone-200"><div className="h-full rounded-full bg-anzu-600" style={{ width: `${resumen.avance}%` }} /></div>
          <p className="mt-1 text-right text-xs text-stone-500">{resumen.avance} % cobrado</p>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tarjeta href="/admin/cobranza?estado=vencido" etiqueta="Morosos" valor={String(lista.length)} detalle={lista.length ? formatMXN(totalMora / 100) : "Al corriente"} tono={lista.length ? "rojo" : "verde"} />
        <Tarjeta href="/admin/unidades?estado=vacia" etiqueta="Unidades vacías" valor={String(vacias.length)} detalle={vacias.length ? "Sin renta" : "Todas ocupadas"} tono={vacias.length ? "ambar" : "verde"} />
        <Tarjeta href="/admin/incidencias" etiqueta="Incidencias abiertas" valor={String(incidencias.length)} detalle={incidencias.filter((i) => ["alta", "urgente"].includes(i.prioridad)).length + " alta/urgente"} tono={incidencias.length ? "ambar" : "verde"} />
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Panel titulo="Morosos" vacio="Nadie con atraso. 🎉" href="/admin/cobranza?estado=vencido">
          {lista.slice(0, 6).map((m) => {
            const ctx = contextoDe.get(m.contratoId) ?? null;
            const cargoMasViejo = [...m.cargos].sort((a, b) => a.vence.localeCompare(b.vence))[0]!;
            return (
              <Fila key={m.contratoId} href={`/admin/cobranza/${cargoMasViejo.id}`} titulo={ETIQ(ctx)} sub={un(ctx?.inquilinos)?.nombre ?? "—"}
                derecha={<><div className="font-medium">{formatMXN(m.saldo / 100)}</div><Insignia tono="rojo">{m.dias} d de atraso</Insignia></>} />
            );
          })}
        </Panel>

        <Panel titulo="Contratos que vencen en 60 días" vacio="Ninguno por vencer." href="/admin/contratos?estado=activo">
          {vencen.slice(0, 6).map((c) => (
            <Fila key={c.id} href={`/admin/contratos/${c.id}`} titulo={ETIQ(c)} sub={`${un(c.inquilinos)?.nombre ?? "—"} · ${c.fecha_fin < hoy ? "terminó" : "termina"} ${formatFecha(c.fecha_fin)}`}
              derecha={c.fecha_fin < hoy
                ? <Insignia tono="rojo">Vencido hace {diasEntre(c.fecha_fin, hoy)} d</Insignia>
                : <Insignia tono={diasEntre(hoy, c.fecha_fin) <= 15 ? "rojo" : "ambar"}>{diasEntre(hoy, c.fecha_fin) === 0 ? "Hoy" : `${diasEntre(hoy, c.fecha_fin)} d`}</Insignia>} />
          ))}
        </Panel>

        <Panel titulo="Incidencias abiertas" vacio="Sin incidencias abiertas." href="/admin/incidencias">
          {incidencias.slice(0, 6).map((i) => (
            <Fila key={i.id} href={`/admin/incidencias/${i.id}`} titulo={i.descripcion} sub={`${ETIQ(i)} · hace ${diasEntre(i.fecha, hoy)} d`}
              derecha={<Insignia tono={TONO_PRIORIDAD[i.prioridad]}>{ETIQUETA_PRIORIDAD[i.prioridad]}</Insignia>} />
          ))}
        </Panel>

        <Panel titulo="Unidades vacías" vacio="Todas las unidades están ocupadas." href="/admin/unidades?estado=vacia">
          {vacias.slice(0, 6).map((u) => (
            <Fila key={u.id} href={`/admin/contratos/nuevo?unidad=${u.id}`} titulo={`${un(u.propiedades)?.nombre ?? "—"} · ${u.identificador}`} sub="Crear contrato" />
          ))}
        </Panel>
      </div>
    </div>
  );
}

function Kpi({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="rounded-lg bg-stone-50 px-2 py-3">
      <div className="text-xs text-stone-500">{etiqueta}</div>
      <div className="mt-0.5 text-sm font-semibold sm:text-lg">{valor}</div>
    </div>
  );
}

const BORDE = { rojo: "border-red-200", ambar: "border-amber-200", verde: "border-green-200" } as const;
function Tarjeta({ href, etiqueta, valor, detalle, tono }: { href: string; etiqueta: string; valor: string; detalle: string; tono: keyof typeof BORDE }) {
  return (
    <Link href={href} className={`rounded-xl border bg-white p-3 ${BORDE[tono]} ${etiqueta === "Incidencias abiertas" ? "col-span-2 sm:col-span-1" : ""}`}>
      <div className="text-xs text-stone-500">{etiqueta}</div>
      <div className="text-2xl font-semibold">{valor}</div>
      <div className="text-xs text-stone-600">{detalle}</div>
    </Link>
  );
}

function Panel({ titulo, vacio, href, children }: { titulo: string; vacio: string; href: string; children: React.ReactNode[] | React.ReactNode }) {
  const hijos = Array.isArray(children) ? children : [children];
  return (
    <section className="rounded-xl border border-stone-200 bg-white">
      <div className="flex items-baseline justify-between px-4 pt-3">
        <h2 className="font-semibold">{titulo}</h2>
        <Link href={href} className="text-sm text-anzu-700 underline">Ver todo</Link>
      </div>
      {hijos.length === 0 ? <p className="px-4 py-5 text-sm text-stone-500">{vacio}</p> : <ul className="mt-1 divide-y divide-stone-100">{hijos}</ul>}
    </section>
  );
}

function Fila({ href, titulo, sub, derecha }: { href: string; titulo: string; sub?: string; derecha?: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-4 py-2.5 active:bg-stone-50">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{titulo}</span>
          {sub ? <span className="block truncate text-xs text-stone-500">{sub}</span> : null}
        </span>
        {derecha ? <span className="shrink-0 space-y-1 text-right text-sm">{derecha}</span> : null}
      </Link>
    </li>
  );
}
