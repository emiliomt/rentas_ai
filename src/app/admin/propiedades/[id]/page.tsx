import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Insignia, ItemLista, Lista } from "@/components/crud/ui";
import { valoresDeFila } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { actualizarPropiedad, eliminarPropiedad } from "../actions";
import { camposPropiedad, CLAVES_PROPIEDAD } from "../campos";
import { ETIQUETA_ESTADO_UNIDAD, TONO_ESTADO_UNIDAD } from "../../unidades/campos";

export const metadata = { title: "Propiedad" };

export default async function EditarPropiedad({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [{ data: p }, { data: props }, { data: unidades }] = await Promise.all([
    supabase.from("propiedades").select("*").eq("id", id).maybeSingle(),
    supabase.from("propietarios").select("id, nombre").order("nombre"),
    supabase.from("unidades").select("id, identificador, estado").eq("propiedad_id", id).order("identificador"),
  ]);
  if (!p) notFound();
  const opciones = (props ?? []).map((x) => ({ valor: x.id as string, etiqueta: x.nombre as string }));

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={p.nombre} volverHref="/admin/propiedades" />
      <FormularioCrud campos={camposPropiedad(opciones)} valores={valoresDeFila(p, CLAVES_PROPIEDAD)}
        accion={actualizarPropiedad.bind(null, id)} cancelarHref="/admin/propiedades" />

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Unidades</h2>
          <Link href={`/admin/unidades/nuevo?propiedad=${id}`} className="text-sm text-anzu-700 underline">Agregar unidad</Link>
        </div>
        {unidades?.length ? (
          <Lista>
            {unidades.map((u) => (
              <ItemLista key={u.id} href={`/admin/unidades/${u.id}`} titulo={u.identificador}
                derecha={<Insignia tono={TONO_ESTADO_UNIDAD[u.estado as string]}>{ETIQUETA_ESTADO_UNIDAD[u.estado as string]}</Insignia>} />
            ))}
          </Lista>
        ) : <p className="text-sm text-stone-500">Sin unidades todavía.</p>}
      </section>

      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarPropiedad.bind(null, id)} confirmar={`¿Eliminar ${p.nombre}? Solo se puede si no tiene unidades.`} />
      </div>
    </div>
  );
}
