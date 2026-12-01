import { Filtros, Insignia } from "@/components/crud/ui";
import { requirePropietario } from "@/lib/auth";
import { urlFirmada } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { diasEntre, formatFecha, hoyMx } from "@/lib/dates";
import { ETIQUETA_ESTADO_INC, ETIQUETA_PRIORIDAD, ORDEN_PRIORIDAD, TONO_ESTADO_INC, TONO_PRIORIDAD } from "@/lib/etiquetas";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Incidencias" };

type Fila = {
  id: string; descripcion: string; prioridad: string; estado: string; fecha: string; resuelta_en: string | null; fotos: string[];
  unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
};

export default async function IncidenciasPortalPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const { vista } = await searchParams;
  await requirePropietario();
  const todas = vista === "todas";
  const supabase = await createClient();
  let consulta = supabase.from("incidencias").select("id, descripcion, prioridad, estado, fecha, resuelta_en, fotos, unidades(identificador, propiedades(nombre))");
  if (!todas) consulta = consulta.in("estado", ["abierta", "en_proceso"]);
  const { data, error } = await consulta;
  const hoy = hoyMx();
  const filas = ((data ?? []) as unknown as Fila[]).sort(
    (a, b) => (todas ? b.fecha.localeCompare(a.fecha) : (ORDEN_PRIORIDAD[a.prioridad] ?? 9) - (ORDEN_PRIORIDAD[b.prioridad] ?? 9) || a.fecha.localeCompare(b.fecha)));
  const urls = await Promise.all(filas.map((f) => Promise.all((f.fotos ?? []).map((p) => urlFirmada(supabase, "incidencias", p)))));

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-semibold">Incidencias</h1>
      <Filtros base="/portal/incidencias" param="vista" actual={todas ? "todas" : undefined} etiquetaTodos="Abiertas" opciones={[{ valor: "todas", etiqueta: "Todas" }]} />
      {error ? <p role="alert" className="mb-3 text-sm text-red-700">No pudimos cargar las incidencias.</p> : null}
      {filas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">{todas ? "No hay incidencias registradas." : "No hay incidencias abiertas. 🎉"}</p>
      ) : (
        <ul className="space-y-3">
          {filas.map((f, i) => {
            const abierta = ["abierta", "en_proceso"].includes(f.estado);
            return (
              <li key={f.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block font-medium">{f.descripcion}</span>
                    <span className="block text-sm text-stone-500">
                      {un(f.unidades?.propiedades)?.nombre ?? "—"} · {f.unidades?.identificador ?? "—"} · {formatFecha(f.fecha)}
                      {abierta ? ` · hace ${diasEntre(f.fecha, hoy)} d` : f.resuelta_en ? ` · resuelta ${formatFecha(f.resuelta_en)}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 space-y-1 text-right">
                    <Insignia tono={TONO_PRIORIDAD[f.prioridad]}>{ETIQUETA_PRIORIDAD[f.prioridad]}</Insignia>
                    <span className="block"><Insignia tono={TONO_ESTADO_INC[f.estado]}>{ETIQUETA_ESTADO_INC[f.estado]}</Insignia></span>
                  </span>
                </div>
                {urls[i]?.some(Boolean) ? (
                  <ul className="mt-3 flex gap-2 overflow-x-auto">
                    {urls[i]!.map((u, n) => u ? (
                      <li key={n} className="shrink-0">
                        <a href={u} target="_blank" rel="noopener noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={u} alt={`Foto ${n + 1} de la incidencia`} className="size-24 rounded-lg border border-stone-200 object-cover" loading="lazy" />
                        </a>
                      </li>
                    ) : null)}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-stone-500">¿Ves algo que reportar? Avísale a Anzu y la registramos.</p>
    </div>
  );
}
