import { notFound } from "next/navigation";
import { z } from "zod";
import { urlFirmada } from "@/lib/archivos";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Aviso, Encabezado } from "@/components/crud/ui";
import { valoresDeFila } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { actualizarContrato, eliminarContrato } from "../actions";
import { camposContrato, CLAVES_CONTRATO } from "../campos";
import { cargarOpciones } from "../opciones";

export const metadata = { title: "Contrato" };

export default async function EditarContrato({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: c } = await supabase.from("contratos").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ unidades, inquilinos }, pdfUrl, { count: cargos }] = await Promise.all([
    cargarOpciones(supabase),
    urlFirmada(supabase, "contratos", c.archivo_pdf),
    supabase.from("cargos").select("id", { count: "exact", head: true }).eq("contrato_id", id),
  ]);

  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Contrato" volverHref="/admin/contratos" />
      {pdfUrl ? (
        <p className="mb-4 text-sm">PDF actual: <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">abrir contrato</a>
          <span className="text-stone-500"> (enlace temporal; subir otro lo reemplaza)</span></p>
      ) : null}
      {cargos ? <Aviso tono="azul">Este contrato tiene {cargos} cargo(s) generado(s). Si cambias la renta, no se modifican los cargos ya emitidos.</Aviso> : null}
      <FormularioCrud campos={camposContrato({ unidades, inquilinos, edicion: true })} valores={valoresDeFila(c, CLAVES_CONTRATO)}
        accion={actualizarContrato.bind(null, id)} cancelarHref="/admin/contratos" />
      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarContrato.bind(null, id)} confirmar="¿Eliminar este contrato? Solo se puede si no tiene cargos ni pagos." />
      </div>
    </div>
  );
}
