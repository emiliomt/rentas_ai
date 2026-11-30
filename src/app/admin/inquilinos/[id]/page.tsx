import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { urlFirmada } from "@/lib/archivos";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Insignia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { valoresDeFila } from "@/lib/crud";
import { formatFecha } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { actualizarInquilino, eliminarInquilino } from "../actions";
import { camposInquilino, CLAVES_INQUILINO } from "../campos";

export const metadata = { title: "Inquilino" };

type ContratoFila = {
  id: string; estado: string; fecha_inicio: string; fecha_fin: string;
  unidades: { identificador: string } | { identificador: string }[] | null;
};

export default async function EditarInquilino({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [{ data: i }, { data: contratos }] = await Promise.all([
    supabase.from("inquilinos").select("*").eq("id", id).maybeSingle(),
    supabase.from("contratos").select("id, estado, fecha_inicio, fecha_fin, unidades(identificador)").eq("inquilino_id", id).order("fecha_inicio", { ascending: false }),
  ]);
  if (!i) notFound();
  const avalUrl = await urlFirmada(supabase, "inquilinos", i.aval_archivo);
  const lista = (contratos ?? []) as unknown as ContratoFila[];

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={i.nombre} volverHref="/admin/inquilinos" />
      {avalUrl ? (
        <p className="mb-4 text-sm">Aval actual: <a href={avalUrl} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">ver archivo</a>
          <span className="text-stone-500"> (enlace temporal; subir otro lo reemplaza)</span></p>
      ) : null}
      <FormularioCrud campos={camposInquilino(true)} valores={valoresDeFila(i, CLAVES_INQUILINO)}
        accion={actualizarInquilino.bind(null, id)} cancelarHref="/admin/inquilinos" />

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Contratos</h2>
          <Link href={`/admin/contratos/nuevo?inquilino=${id}`} className="text-sm text-anzu-700 underline">Nuevo contrato</Link>
        </div>
        {lista.length ? (
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {lista.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/contratos/${c.id}`} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span>{un(c.unidades)?.identificador ?? "—"} · {formatFecha(c.fecha_inicio)} – {formatFecha(c.fecha_fin)}</span>
                  <Insignia tono={c.estado === "activo" ? "verde" : "gris"}>{c.estado}</Insignia>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-stone-500">Sin contratos.</p>}
      </section>

      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarInquilino.bind(null, id)} confirmar={`¿Eliminar a ${i.nombre}? Solo se puede si no tiene contratos.`} />
      </div>
    </div>
  );
}
