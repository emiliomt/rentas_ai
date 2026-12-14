import Link from "next/link";
import { BotonAccion, FormularioConciliar, FormularioMotivo } from "@/components/crud/acciones-pendientes";
import { Encabezado, Insignia } from "@/components/crud/ui";
import { saldoCentavos } from "@/domain/cobranza";
import { urlFirmada } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { formatFecha, formatPeriodo } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { ETIQUETA_METODO } from "../campos";
import { confirmarComprobante, conciliarPago, descartarPago, rechazarComprobante } from "./actions";

export const metadata = { title: "Pagos pendientes" };

type Etiq = { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null };
type Pendiente = {
  id: string; tipo: "sin_match" | "excedente" | "comprobante"; monto: number; fecha: string; metodo: string; referencia: string | null;
  clabe: string | null; comprobante_path: string | null; nota: string | null; cargo_id: string | null; contrato_id: string | null;
  cargos: { periodo: string; contratos: { unidades: Etiq | null; inquilinos: { nombre: string } | { nombre: string }[] | null } | null } | { periodo: string }[] | null;
};
type CargoAbierto = { id: string; periodo: string; monto: number; contrato_id: string; pagos: { monto: number }[]; contratos: { unidades: Etiq | null } | null };

const etiquetaUnidad = (u: Etiq | null | undefined) => `${un(u?.propiedades)?.nombre ?? "—"} · ${u?.identificador ?? "—"}`;

export default async function PendientesPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pagos_pendientes")
    .select("id, tipo, monto, fecha, metodo, referencia, clabe, comprobante_path, nota, cargo_id, contrato_id, cargos(periodo, contratos(unidades(identificador, propiedades(nombre)), inquilinos(nombre)))")
    .eq("estado", "pendiente").order("created_at");
  const todos = (data ?? []) as unknown as Pendiente[];
  const comprobantes = todos.filter((p) => p.tipo === "comprobante");
  const porConciliar = todos.filter((p) => p.tipo !== "comprobante");

  const { data: abiertos } = await supabase.from("cargos")
    .select("id, periodo, monto, contrato_id, pagos(monto), contratos(unidades(identificador, propiedades(nombre)))")
    .neq("estado", "pagado").order("vence");
  const cargosConSaldo = ((abiertos ?? []) as unknown as CargoAbierto[]).filter((c) => saldoCentavos(c) > 0);
  const opcionesCargo = (contratoId: string | null) => cargosConSaldo
    .filter((c) => !contratoId || c.contrato_id === contratoId)
    .map((c) => ({ valor: c.id, etiqueta: `${etiquetaUnidad(un(c.contratos)?.unidades)} · ${formatPeriodo(c.periodo)} · saldo ${formatMXN(saldoCentavos(c) / 100)}` }));
  const urls = await Promise.all(comprobantes.map((p) => urlFirmada(supabase, "comprobantes", p.comprobante_path)));

  return (
    <div className="max-w-3xl">
      <Encabezado titulo="Pagos pendientes" volverHref="/admin/cobranza" />
      {error ? <p role="alert" className="mb-4 text-sm text-red-700">No se pudieron cargar los pendientes.</p> : null}

      <section className="mb-8">
        <h2 className="mb-1 font-semibold">Por verificar ({comprobantes.length})</h2>
        <p className="mb-3 text-sm text-stone-600">Comprobantes adjuntos. El cargo no cambia hasta que confirmes el pago.</p>
        {comprobantes.length === 0 ? <p className="text-sm text-stone-500">No hay comprobantes por verificar.</p> : (
          <ul className="space-y-3">
            {comprobantes.map((p, i) => {
              const cargo = un(p.cargos as { periodo: string; contratos: { unidades: Etiq | null; inquilinos: { nombre: string } | { nombre: string }[] | null } | null } | null);
              return (
                <li key={p.id} data-testid="por-verificar" className="rounded-xl border border-stone-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{formatMXN(Number(p.monto))} <span className="text-sm font-normal text-stone-500">· {ETIQUETA_METODO[p.metodo] ?? p.metodo} · {formatFecha(p.fecha)}</span></p>
                      <p className="text-sm text-stone-600">
                        {etiquetaUnidad(cargo?.contratos?.unidades)} · {un(cargo?.contratos?.inquilinos)?.nombre ?? "—"}{cargo ? ` · ${formatPeriodo(cargo.periodo)}` : ""}
                      </p>
                      {p.nota ? <p className="mt-1 text-sm text-stone-500">Nota: {p.nota}</p> : null}
                      <p className="mt-1 text-sm">
                        {urls[i] ? <a href={urls[i]!} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">ver comprobante</a> : "comprobante no disponible"}
                        {p.cargo_id ? <> · <Link href={`/admin/cobranza/${p.cargo_id}`} className="text-anzu-700 underline">ver cargo</Link></> : null}
                      </p>
                    </div>
                    <Insignia tono="ambar">Por verificar</Insignia>
                  </div>
                  <div className="mt-3 space-y-3 border-t border-stone-100 pt-3">
                    <BotonAccion accion={confirmarComprobante.bind(null, p.id)} etiqueta="Confirmar pago" confirmar="¿Confirmar este pago? Se registra en el cargo y queda tu nombre en el registro." />
                    <FormularioMotivo accion={rechazarComprobante.bind(null, p.id)} etiqueta="Rechazar" placeholder="Motivo del rechazo" />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-1 font-semibold">Por conciliar ({porConciliar.length})</h2>
        <p className="mb-3 text-sm text-stone-600">Depósitos que no pudieron aplicarse solos: CLABE desconocida o dinero de más. Aplícalos a un cargo o descártalos con un motivo.</p>
        {porConciliar.length === 0 ? <p className="text-sm text-stone-500">No hay pagos por conciliar.</p> : (
          <ul className="space-y-3">
            {porConciliar.map((p) => (
              <li key={p.id} data-testid="por-conciliar" className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{formatMXN(Number(p.monto))} <span className="text-sm font-normal text-stone-500">· {ETIQUETA_METODO[p.metodo] ?? p.metodo} · {formatFecha(p.fecha)}</span></p>
                    <p className="text-sm text-stone-600">Ref. {p.referencia ?? "—"}{p.clabe ? <> · CLABE <span className="font-mono">{p.clabe}</span></> : null}</p>
                    {p.nota ? <p className="mt-1 text-sm text-stone-500">{p.nota}</p> : null}
                  </div>
                  <Insignia tono={p.tipo === "sin_match" ? "rojo" : "ambar"}>{p.tipo === "sin_match" ? "Sin match" : "Excedente"}</Insignia>
                </div>
                <div className="mt-3 space-y-3 border-t border-stone-100 pt-3">
                  <FormularioConciliar accion={conciliarPago.bind(null, p.id)} cargos={opcionesCargo(p.contrato_id)} />
                  <FormularioMotivo accion={descartarPago.bind(null, p.id)} etiqueta="Descartar" placeholder="Motivo (p. ej. devuelto al ordenante)" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
