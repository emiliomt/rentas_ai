import { Aviso, Encabezado, Flash, Insignia } from "@/components/crud/ui";
import { tituloTipo, telefonoWhatsApp, type TipoRecordatorio } from "@/domain/recordatorios";
import { requireAdmin } from "@/lib/auth";
import { capitalizar, formatFecha, formatPeriodo } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { cargarRecordatorios, claveRecordatorio, textoRecordatorio } from "@/lib/recordatorios";
import { createClient } from "@/lib/supabase/server";
import { obtenerProveedorMensajeria } from "@/services/mensajeria";
import { crearBorradores, deshacerEnviado, marcarEnviado, procesarBandeja } from "./actions";
import { BotonCopiar } from "./copiar";

export const metadata = { title: "Recordatorios" };
export const dynamic = "force-dynamic";

type Mensaje = {
  id: string; destinatario: string; destinatario_nombre: string | null; plantilla: string; cuerpo: string; estado: string;
  creado_por: "agent" | "human"; creado_por_id: string; error: string | null; proveedor: string | null; enviado_at: string | null; dedupe_key: string | null; created_at: string;
};

const HORA = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", timeZone: "America/Monterrey" });
const ORDEN_SECCIONES: TipoRecordatorio[] = ["atrasado", "vence_hoy", "aviso_previo"];
const TONO: Record<TipoRecordatorio, "rojo" | "ambar" | "azul"> = { atrasado: "rojo", vence_hoy: "ambar", aviso_previo: "azul" };
const AVISOS: Record<string, string> = {
  borradores: "Borradores creados en la bandeja.", "deposito-borrador": "Borrador del depósito creado: revísalo y apruébalo abajo.", descartado: "Mensaje descartado.", manual: "Marcado como enviado por ti.",
  enviados: "Mensajes aprobados y enviados.", simulados: "Mensajes aprobados. Modo prueba: se registraron pero NO salió ningún WhatsApp.",
};
const ERRORES: Record<string, string> = {
  error: "No se pudo completar la acción. Intenta de nuevo.", nada: "No había mensajes por procesar.",
  "sin-servicio": "Aprobados, pero falta SUPABASE_SERVICE_ROLE_KEY en el servidor: no se pudo enviar. Usa «Enviar aprobados» cuando esté configurada.",
  proveedor: "El proveedor de mensajería está mal configurado (MESSAGING_PROVIDER). Los mensajes quedaron aprobados.",
};

const ESTADO_MENSAJE: Record<string, string> = { borrador: "está como borrador, por aprobar", aprobado: "está aprobado, sin enviar", enviado: "ya está enviado", fallido: "falló al enviarse: reintenta desde aquí", descartado: "fue descartado" };
const waLink = (tel: string, texto: string) => `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
const Origen = ({ m }: { m: Mensaje }) => (m.creado_por === "agent" ? <Insignia tono="azul">Agente · {m.creado_por_id.replace(/^(agent|system):/, "")}</Insignia> : <Insignia>Creado por una persona</Insignia>);

export default async function RecordatoriosPage({ searchParams }: { searchParams: Promise<{ ok?: string; n?: string; f?: string; sintel?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const supabase = await createClient();
  const { hoy, lista, enviados, diasAviso, datosPago, cargos, error: errCarga } = await cargarRecordatorios(supabase);
  const COLS = "id, destinatario, destinatario_nombre, plantilla, cuerpo, estado, creado_por, creado_por_id, error, proveedor, enviado_at, dedupe_key, created_at";
  const [abiertos, hechos] = await Promise.all([
    supabase.from("outbound_messages").select(COLS).in("estado", ["borrador", "aprobado", "fallido"]).order("created_at", { ascending: false }).limit(200),
    supabase.from("outbound_messages").select(COLS).eq("estado", "enviado").gte("enviado_at", hoy).order("created_at", { ascending: false }).limit(100),
  ]);
  const msgs = [...(abiertos.data ?? []), ...(hechos.data ?? [])];
  const errMsgs = abiertos.error || hechos.error;
  const mensajes = (msgs ?? []) as unknown as Mensaje[];
  const borradores = mensajes.filter((m) => m.estado === "borrador");
  const aprobados = mensajes.filter((m) => m.estado === "aprobado");
  const fallidos = mensajes.filter((m) => m.estado === "fallido");
  const enviadosHoy = mensajes.filter((m) => m.estado === "enviado");
  const enBandeja = new Set(mensajes.map((m) => m.dedupe_key).filter(Boolean));
  const pendientes = lista.filter((r) => !enviados.has(`${r.cargoId}:${r.tipo}`)).length;
  const sinBorrador = lista.filter((r) => !enBandeja.has(claveRecordatorio(r.cargoId, r.tipo, hoy)) && !enviados.has(`${r.cargoId}:${r.tipo}`) && telefonoWhatsApp(r.cargo.telefono));
  let simulado = true;
  try { simulado = !obtenerProveedorMensajeria().entregaReal; } catch { /* se avisa al intentar enviar */ }

  return (
    <div className="max-w-3xl">
      <Encabezado titulo="Bandeja de mensajes" />
      <Flash clave={sp.ok} mensajes={{ ...AVISOS, "deposito-existente": `Ya existe el mensaje de depósito de esa liquidación (${ESTADO_MENSAJE[sp.e ?? ""] ?? "en la bandeja"}). No se creó otro.` }} />
      {sp.ok && AVISOS[sp.ok] && (sp.n || sp.f) ? <p className="-mt-2 mb-4 text-sm text-stone-600">Enviados: {sp.n ?? 0} · Fallidos: {sp.f ?? 0}{sp.sintel ? ` · Sin teléfono válido: ${sp.sintel}` : ""}</p> : null}
      {sp.ok && ERRORES[sp.ok] ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{ERRORES[sp.ok]}</p> : null}
      {simulado ? (
        <Aviso tono="azul">
          <strong>Modo prueba:</strong> al aprobar, el mensaje queda registrado como «enviado» pero <strong>no sale ningún WhatsApp</strong> (aún no hay cuenta de WhatsApp Business).
          Para mandarlo de verdad usa <strong>Abrir en WhatsApp</strong> y luego <strong>Ya lo envié</strong>.
        </Aviso>
      ) : null}
      {errCarga || errMsgs ? <p role="alert" className="mb-3 text-sm text-red-700">No se pudo cargar la bandeja.</p> : null}
      <p className="mb-4 text-sm text-stone-600">
        Los agentes (y tú) crean <strong>borradores</strong>; nada sale sin tu aprobación. Hoy, {formatFecha(hoy)}: {borradores.length} por aprobar · {aprobados.length} aprobados sin enviar · {fallidos.length} fallidos.
      </p>

      <form action={procesarBandeja}>
        {/* ---------- Borradores ---------- */}
        <section className="mb-8" aria-label="Borradores por aprobar">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Borradores por aprobar <span className="font-normal text-stone-500">({borradores.length})</span></h2>
            {borradores.length > 0 ? <button name="accion" value="aprobar-lote" className="rounded-lg bg-anzu-600 px-4 py-2 text-sm font-medium text-white">Aprobar y enviar marcados</button> : null}
          </div>
          {borradores.length === 0 ? <p className="rounded-xl border border-dashed border-stone-300 bg-white p-4 text-sm text-stone-600">No hay borradores. Los agentes los dejan aquí; también puedes crearlos desde «Sugeridos de hoy».</p> : (
            <ul className="space-y-3">
              {borradores.map((m) => (
                <li key={m.id} data-estado="borrador" className="rounded-xl border border-stone-200 bg-white p-4">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" name="ids" value={m.id} defaultChecked aria-label={`Marcar mensaje a ${m.destinatario_nombre ?? m.destinatario}`} className="mt-1 size-5" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{m.destinatario_nombre ?? `+${m.destinatario}`} <span className="text-sm font-normal text-stone-500">+{m.destinatario}</span></p>
                      <p className="mt-1 flex flex-wrap gap-1"><Origen m={m} /><Insignia>{m.plantilla}</Insignia></p>
                    </div>
                  </div>
                  <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-stone-50 p-3 font-sans text-sm" data-testid="mensaje">{m.cuerpo}</pre>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button name="accion" value={`aprobar:${m.id}`} className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Aprobar y enviar</button>
                    <a href={waLink(m.destinatario, m.cuerpo)} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Abrir en WhatsApp</a>
                    <button name="accion" value={`manual:${m.id}`} className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Ya lo envié</button>
                    <button name="accion" value={`descartar:${m.id}`} className="ml-auto text-sm text-stone-500 underline">Descartar</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---------- Aprobados sin enviar y fallidos ---------- */}
        {aprobados.length + fallidos.length > 0 ? (
          <section className="mb-8" aria-label="Aprobados y fallidos">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="font-semibold">Aprobados sin enviar y fallidos <span className="font-normal text-stone-500">({aprobados.length + fallidos.length})</span></h2>
              {aprobados.length > 0 ? <button name="accion" value="enviar-aprobados" className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Enviar aprobados</button> : null}
            </div>
            <ul className="space-y-3">
              {[...fallidos, ...aprobados].map((m) => (
                <li key={m.id} data-estado={m.estado} className={`rounded-xl border bg-white p-4 ${m.estado === "fallido" ? "border-red-200" : "border-amber-200"}`}>
                  <p className="font-medium">{m.destinatario_nombre ?? `+${m.destinatario}`} <Insignia tono={m.estado === "fallido" ? "rojo" : "ambar"}>{m.estado === "fallido" ? "Fallido" : "Aprobado"}</Insignia></p>
                  {m.error ? <p className="mt-1 text-sm text-red-700">{m.error}</p> : null}
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-stone-50 p-3 font-sans text-sm">{m.cuerpo}</pre>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {m.estado === "fallido" ? <button name="accion" value={`reintentar:${m.id}`} className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Reintentar</button> : null}
                    <a href={waLink(m.destinatario, m.cuerpo)} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Abrir en WhatsApp</a>
                    <button name="accion" value={`manual:${m.id}`} className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Ya lo envié</button>
                    <button name="accion" value={`descartar:${m.id}`} className="ml-auto text-sm text-stone-500 underline">Descartar</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </form>

      {/* ---------- Sugeridos de hoy (cobranza) ---------- */}
      <section className="mb-8" aria-label="Sugeridos de hoy">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Sugeridos de hoy <span className="font-normal text-stone-500">({lista.length === 0 ? "nada por recordar" : `${pendientes} por enviar de ${lista.length}`})</span></h2>
          {sinBorrador.length > 0 ? (
            <form action={crearBorradores.bind(null, null, null)}><button className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Crear {sinBorrador.length} borrador(es)</button></form>
          ) : null}
        </div>
        {!datosPago && cargos.some((c) => !c.clabe) ? <Aviso>Hay contratos sin CLABE y los mensajes no incluyen datos de pago. Agrégalos en <a className="underline" href="/admin/configuracion">Configuración</a>.</Aviso> : null}
        {lista.length === 0 && !errCarga ? <p className="rounded-xl border border-dashed border-stone-300 bg-white p-4 text-sm text-stone-600">Hoy no vence nada ni toca insistir en atrasos. 🎉</p> : null}
        {ORDEN_SECCIONES.map((tipo) => {
          const items = lista.filter((r) => r.tipo === tipo);
          if (!items.length) return null;
          return (
            <div key={tipo} className="mb-4" aria-label={tituloTipo(tipo, diasAviso)}>
              <h3 className="mb-2 text-sm font-semibold text-stone-700">{tituloTipo(tipo, diasAviso)} ({items.length})</h3>
              <ul className="space-y-3">
                {items.map((r) => {
                  const texto = textoRecordatorio(r, datosPago);
                  const tel = telefonoWhatsApp(r.cargo.telefono);
                  const enviadoEn = enviados.get(`${r.cargoId}:${r.tipo}`);
                  const yaEnviado = enviados.has(`${r.cargoId}:${r.tipo}`);
                  const yaBorrador = enBandeja.has(claveRecordatorio(r.cargoId, r.tipo, hoy));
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
                          <a href={waLink(tel, texto)} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-anzu-600 px-3.5 py-2 text-sm font-medium text-white">Abrir en WhatsApp</a>
                        ) : <span className="text-sm text-amber-800">Sin teléfono válido: copia el texto o agrega el teléfono del inquilino.</span>}
                        {tel && !yaEnviado ? (yaBorrador ? <Insignia tono="azul">En la bandeja</Insignia> : (
                          <form action={crearBorradores.bind(null, r.cargoId, r.tipo)}><button className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">Crear borrador</button></form>
                        )) : null}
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
            </div>
          );
        })}
      </section>

      {/* ---------- Enviados hoy ---------- */}
      {enviadosHoy.length > 0 ? (
        <section aria-label="Enviados hoy" className="mb-8">
          <h2 className="mb-2 font-semibold">Enviados hoy <span className="font-normal text-stone-500">({enviadosHoy.length})</span></h2>
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white text-sm">
            {enviadosHoy.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 truncate">{m.destinatario_nombre ?? `+${m.destinatario}`} · {m.plantilla}</span>
                <span className="shrink-0 text-stone-500">{m.proveedor === "dry-run" ? "Simulado" : m.proveedor === "manual" ? "Manual" : "Enviado"}{m.enviado_at ? ` · ${HORA.format(new Date(m.enviado_at))}` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
