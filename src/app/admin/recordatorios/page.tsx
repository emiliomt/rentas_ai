import { Aviso, Encabezado, Insignia } from "@/components/crud/ui";
import { mensajeRecordatorio, recordatoriosDelDia, telefonoWhatsApp, tituloTipo, type CargoParaRecordatorio, type TipoRecordatorio } from "@/domain/recordatorios";
import { requireAdmin } from "@/lib/auth";
import { un } from "@/lib/consultas";
import { capitalizar, formatFecha, formatPeriodo, hoyMx } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { deshacerEnviado, marcarEnviado } from "./actions";
import { BotonCopiar } from "./copiar";

export const metadata = { title: "Recordatorios" };
export const dynamic = "force-dynamic";

type Rel<T> = T | T[] | null;
type Fila = {
  id: string; monto: number; vence: string; periodo: string; pagos: { monto: number }[];
  contratos: { clabe_referencia: string | null; unidades: { identificador: string; propiedades: Rel<{ nombre: string }> } | null; inquilinos: Rel<{ nombre: string; telefono: string | null }> } | null;
};

const HORA = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", timeZone: "America/Monterrey" });
const ORDEN_SECCIONES: TipoRecordatorio[] = ["atrasado", "vence_hoy", "aviso_previo"];
const TONO: Record<TipoRecordatorio, "rojo" | "ambar" | "azul"> = { atrasado: "rojo", vence_hoy: "ambar", aviso_previo: "azul" };

export default async function RecordatoriosPage() {
  await requireAdmin();
  const hoy = hoyMx();
  const supabase = await createClient();

  const [cargosRes, cfgRes, logRes] = await Promise.all([
    supabase.from("cargos").select("id, monto, vence, periodo, pagos(monto), contratos(clabe_referencia, unidades(identificador, propiedades(nombre)), inquilinos(nombre, telefono))").neq("estado", "pagado"),
    supabase.from("configuracion").select("dias_aviso_previo, datos_pago").eq("id", 1).maybeSingle(),
    supabase.from("recordatorios_log").select("cargo_id, tipo, marcado_enviado_en").eq("fecha", hoy),
  ]);
  const diasAviso = Number(cfgRes.data?.dias_aviso_previo ?? 3);
  const datosPago = (cfgRes.data?.datos_pago as string | null) ?? null;

  const cargos: CargoParaRecordatorio[] = ((cargosRes.data ?? []) as unknown as Fila[]).map((c) => ({
    id: c.id, monto: c.monto, vence: c.vence, periodo: c.periodo, pagos: c.pagos ?? [],
    propiedad: un(c.contratos?.unidades?.propiedades)?.nombre ?? "—", unidad: c.contratos?.unidades?.identificador ?? "—",
    inquilino: un(c.contratos?.inquilinos)?.nombre ?? "Inquilino", telefono: un(c.contratos?.inquilinos)?.telefono ?? null,
    clabe: c.contratos?.clabe_referencia ?? null,
  }));
  const lista = recordatoriosDelDia(cargos, hoy, { diasAviso });
  const enviados = new Map((logRes.data ?? []).map((l) => [`${l.cargo_id}:${l.tipo}`, l.marcado_enviado_en as string | null]));
  const pendientes = lista.filter((r) => !enviados.has(`${r.cargoId}:${r.tipo}`)).length;
  const error = cargosRes.error || cfgRes.error || logRes.error;

  return (
    <div className="max-w-3xl">
      <Encabezado titulo="Recordatorios de hoy" />
      <p className="mb-4 text-sm text-stone-600">
        {capitalizar(formatFecha(hoy))} · {lista.length === 0 ? "nada por recordar hoy" : `${pendientes} por enviar de ${lista.length}`}.{" "}
        <strong>El sistema no envía mensajes</strong>: copia el texto o ábrelo en WhatsApp y envíalo tú.
      </p>
      {error ? <p role="alert" className="mb-3 text-sm text-red-700">No se pudo cargar la lista.</p> : null}
      {!datosPago && cargos.some((c) => !c.clabe) ? <Aviso>Hay contratos sin CLABE y los mensajes no incluyen datos de pago. Agrégalos en <a className="underline" href="/admin/configuracion">Configuración</a> para que el inquilino sepa dónde depositar.</Aviso> : null}

      {lista.length === 0 && !error ? (
        <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">Hoy no vence nada ni toca insistir en atrasos. 🎉</p>
      ) : null}

      {ORDEN_SECCIONES.map((tipo) => {
        const items = lista.filter((r) => r.tipo === tipo);
        if (!items.length) return null;
        return (
          <section key={tipo} className="mb-6" aria-label={tituloTipo(tipo, diasAviso)}>
            <h2 className="mb-2 font-semibold">{tituloTipo(tipo, diasAviso)} <span className="font-normal text-stone-500">({items.length})</span></h2>
            <ul className="space-y-3">
              {items.map((r) => {
                const texto = mensajeRecordatorio(r, { datosPago });
                const tel = telefonoWhatsApp(r.cargo.telefono);
                const enviadoEn = enviados.get(`${r.cargoId}:${r.tipo}`);
                const yaEnviado = enviados.has(`${r.cargoId}:${r.tipo}`);
                return (
                  <li key={`${r.cargoId}:${r.tipo}`} data-tipo={tipo} className={`rounded-xl border bg-white p-4 ${yaEnviado ? "border-green-200 opacity-80" : "border-stone-200"}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{r.cargo.inquilino}</p>
                        <p className="text-sm text-stone-500">{r.cargo.propiedad} · {r.cargo.unidad} · {capitalizar(formatPeriodo(r.cargo.periodo))}</p>
                      </div>
                      <div className="shrink-0 space-y-1 text-right text-sm">
                        <p className="font-medium">{formatMXN(r.saldo / 100)}</p>
                        <Insignia tono={TONO[tipo]}>{tipo === "atrasado" ? `${r.diasAtraso} d de atraso` : tipo === "vence_hoy" ? "Vence hoy" : `En ${r.diasParaVencer} d`}</Insignia>
                      </div>
                    </div>
                    <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-stone-50 p-3 font-sans text-sm" data-testid="mensaje">{texto}</pre>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <BotonCopiar texto={texto} />
                      {tel ? (
                        <a href={`https://wa.me/${tel}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer"
                          className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Abrir en WhatsApp</a>
                      ) : <span className="text-sm text-amber-800">Sin teléfono válido: copia el texto o agrega el teléfono del inquilino.</span>}
                      {yaEnviado ? (
                        <form action={deshacerEnviado.bind(null, r.cargoId, r.tipo)} className="ml-auto flex items-center gap-2 text-sm">
                          <span className="text-green-800">Enviado ✓{enviadoEn ? ` ${HORA.format(new Date(enviadoEn))}` : ""}</span>
                          <button className="text-stone-500 underline">Deshacer</button>
                        </form>
                      ) : (
                        <form action={marcarEnviado.bind(null, r.cargoId, r.tipo)} className="ml-auto">
                          <button className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Marcar enviado</button>
                        </form>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
