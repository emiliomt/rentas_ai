import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Flash, Insignia } from "@/components/crud/ui";
import { urlFirmada } from "@/lib/archivos";
import { valoresDeFila } from "@/lib/crud";
import { formatFecha } from "@/lib/dates";
import { cargarUnidades } from "@/lib/opciones";
import { createClient } from "@/lib/supabase/server";
import { actualizarIncidencia, eliminarIncidencia, quitarFoto } from "../actions";
import { camposIncidencia, CLAVES_INCIDENCIA, ETIQUETA_ESTADO_INC, TONO_ESTADO_INC } from "../campos";

export const metadata = { title: "Incidencia" };

export default async function IncidenciaPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> }) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: i } = await supabase.from("incidencias").select("*").eq("id", id).maybeSingle();
  if (!i) notFound();
  const fotos: string[] = i.fotos ?? [];
  const [unidades, urls] = await Promise.all([cargarUnidades(supabase), Promise.all(fotos.map((f) => urlFirmada(supabase, "incidencias", f)))]);

  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Incidencia" volverHref="/admin/incidencias" />
      <Flash clave={ok} mensajes={{ creada: "Incidencia registrada." }} />
      <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <Insignia tono={TONO_ESTADO_INC[i.estado]}>{ETIQUETA_ESTADO_INC[i.estado]}</Insignia>
        Registrada {formatFecha(i.fecha)}{i.resuelta_en ? ` · resuelta ${formatFecha(i.resuelta_en)}` : ""}
      </p>

      {fotos.length ? (
        <ul className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {fotos.map((f, n) => (
            <li key={f} className="overflow-hidden rounded-xl border border-stone-200 bg-white">
              {urls[n] ? (
                <a href={urls[n]!} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={urls[n]!} alt={`Foto ${n + 1} de la incidencia`} className="aspect-square w-full object-cover" loading="lazy" />
                </a>
              ) : <div className="flex aspect-square items-center justify-center text-sm text-stone-500">No disponible</div>}
              <form action={quitarFoto.bind(null, id)} className="p-2 text-center">
                <input type="hidden" name="path" value={f} />
                <button className="text-sm text-red-700 underline">Quitar</button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}

      <FormularioCrud campos={camposIncidencia({ unidades, edicion: true })} valores={valoresDeFila(i, CLAVES_INCIDENCIA)}
        accion={actualizarIncidencia.bind(null, id)} cancelarHref="/admin/incidencias" />
      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarIncidencia.bind(null, id)} confirmar="¿Eliminar esta incidencia y sus fotos?" />
      </div>
    </div>
  );
}
