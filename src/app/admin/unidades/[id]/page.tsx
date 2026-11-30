import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Insignia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { valoresDeFila } from "@/lib/crud";
import { formatFecha } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { actualizarUnidad, eliminarUnidad } from "../actions";
import { camposUnidad, CLAVES_UNIDAD } from "../campos";

export const metadata = { title: "Unidad" };

type ContratoFila = {
  id: string; estado: string; renta_mensual: number; fecha_inicio: string; fecha_fin: string;
  inquilinos: { nombre: string } | { nombre: string }[] | null;
};

export default async function EditarUnidad({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [{ data: u }, { data: props }, { data: contratos }] = await Promise.all([
    supabase.from("unidades").select("*").eq("id", id).maybeSingle(),
    supabase.from("propiedades").select("id, nombre").order("nombre"),
    supabase.from("contratos").select("id, estado, renta_mensual, fecha_inicio, fecha_fin, inquilinos(nombre)")
      .eq("unidad_id", id).order("fecha_inicio", { ascending: false }),
  ]);
  if (!u) notFound();
  const opciones = (props ?? []).map((p) => ({ valor: p.id as string, etiqueta: p.nombre as string }));
  const lista = (contratos ?? []) as unknown as ContratoFila[];

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={u.identificador} volverHref="/admin/unidades" />
      <FormularioCrud campos={camposUnidad(opciones, u.estado === "rentada")} valores={valoresDeFila(u, CLAVES_UNIDAD)}
        accion={actualizarUnidad.bind(null, id)} cancelarHref="/admin/unidades" />

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Contratos</h2>
          <Link href={`/admin/contratos/nuevo?unidad=${id}`} className="text-sm text-anzu-700 underline">Nuevo contrato</Link>
        </div>
        {lista.length ? (
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {lista.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/contratos/${c.id}`} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{un(c.inquilinos)?.nombre ?? "—"}</span>
                    <span className="block text-sm text-stone-500">{formatFecha(c.fecha_inicio)} – {formatFecha(c.fecha_fin)} · {formatMXN(c.renta_mensual)}</span>
                  </span>
                  <Insignia tono={c.estado === "activo" ? "verde" : "gris"}>{c.estado}</Insignia>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-stone-500">Sin contratos.</p>}
      </section>

      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarUnidad.bind(null, id)} confirmar={`¿Eliminar ${u.identificador}? Solo se puede si no tiene contratos ni gastos.`} />
      </div>
    </div>
  );
}
