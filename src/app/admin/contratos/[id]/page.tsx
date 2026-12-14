import { notFound } from "next/navigation";
import { z } from "zod";
import { urlFirmada } from "@/lib/archivos";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Aviso, Encabezado, Flash } from "@/components/crud/ui";
import { valoresDeFila } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { actualizarContrato, eliminarContrato, generarClabe } from "../actions";
import { camposContrato, CLAVES_CONTRATO } from "../campos";
import { cargarOpciones } from "../opciones";

export const metadata = { title: "Contrato" };

export default async function EditarContrato({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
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
      <Flash clave={sp.ok} mensajes={{ clabe: "CLABE asignada." }} />
      {sp.err === "clabe" ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo asignar la CLABE. Intenta de nuevo.</p> : null}
      <section className="mb-4 rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="text-sm font-medium text-stone-500">CLABE para depósitos de renta</h2>
        {c.clabe_referencia ? (
          <>
            <p className="mt-1 font-mono text-lg tracking-wider" data-testid="clabe-contrato">{c.clabe_referencia}</p>
            <p className="text-xs text-stone-500">Única de este contrato · proveedor: {c.clabe_proveedor ?? "—"}. Los depósitos a esta CLABE se concilian solos.</p>
          </>
        ) : ["borrador", "activo"].includes(c.estado) ? (
          <form action={generarClabe.bind(null, id)} className="mt-2">
            <p className="mb-2 text-sm text-stone-600">Este contrato aún no tiene CLABE.</p>
            <button className="rounded-lg bg-anzu-600 px-4 py-2.5 text-sm font-medium text-white">Generar CLABE</button>
          </form>
        ) : <p className="mt-1 text-sm text-stone-500">Sin CLABE (contrato {c.estado}).</p>}
      </section>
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
