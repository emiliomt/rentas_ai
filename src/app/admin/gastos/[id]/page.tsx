import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { GenerarEnlaceAprobacion } from "@/components/crud/enlace-aprobacion";
import { Aviso, Encabezado } from "@/components/crud/ui";
import { urlFirmada } from "@/lib/archivos";
import { valoresDeFila } from "@/lib/crud";
import { formatFecha, hoyMx } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { cargarUnidades } from "@/lib/opciones";
import { createClient } from "@/lib/supabase/server";
import { actualizarGasto, eliminarGasto, generarEnlaceAprobacion } from "../actions";
import { camposGasto, CLAVES_GASTO } from "../campos";

export const metadata = { title: "Gasto" };

export default async function EditarGasto({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: g } = await supabase.from("gastos").select("*").eq("id", id).maybeSingle();
  if (!g) notFound();
  const [unidades, url] = await Promise.all([cargarUnidades(supabase), urlFirmada(supabase, "comprobantes", g.comprobante_path)]);

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={g.concepto} volverHref="/admin/gastos" />
      {url ? (
        <p className="mb-4 text-sm">
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">Ver comprobante</a>
          <span className="text-stone-500"> (enlace temporal; subir otro lo reemplaza)</span>
        </p>
      ) : <Aviso>Este gasto no tiene comprobante. Puedes adjuntarlo abajo.</Aviso>}
      {g.aprobacion === "pendiente_aprobacion_propietario" ? (
        <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4" aria-label="Aprobación del propietario">
          <h2 className="mb-1 font-semibold text-amber-900">Pendiente de aprobación del propietario</h2>
          <p className="mb-3 text-sm text-amber-900">El monto supera el umbral configurado, así que no se le cobra hasta que lo apruebe. Genera un enlace de un solo uso para que decida sin iniciar sesión.</p>
          <GenerarEnlaceAprobacion accion={generarEnlaceAprobacion.bind(null, id)} etiqueta="Generar enlace de aprobación" />
        </section>
      ) : g.aprobacion === "aprobado" ? (
        <Aviso tono="azul">Aprobado por el propietario{g.aprobacion_en ? ` el ${formatFecha(String(g.aprobacion_en).slice(0, 10))}` : ""}{g.aprobacion_nota ? `: “${g.aprobacion_nota}”` : ""}.</Aviso>
      ) : g.aprobacion === "rechazado" ? (
        <Aviso>Rechazado por el propietario{g.aprobacion_nota ? `: “${g.aprobacion_nota}”` : ""}. No se le cobra; lo absorbe Anzu.</Aviso>
      ) : null}
      {g.liquidacion_id ? (
        <>
          <Aviso tono="azul">Este gasto ya fue incluido en una liquidación pagada, por lo que no se puede modificar ni eliminar.</Aviso>
          <p className="text-sm text-stone-600">{formatFecha(g.fecha)} · {formatMXN(g.monto)} · {g.categoria}{g.proveedor ? ` · ${g.proveedor}` : ""}</p>
        </>
      ) : (
        <>
          <FormularioCrud campos={camposGasto({ unidades, hoy: hoyMx(), edicion: true })} valores={valoresDeFila(g, CLAVES_GASTO)}
            accion={actualizarGasto.bind(null, id)} cancelarHref="/admin/gastos" />
          <div className="mt-8 border-t border-stone-200 pt-6">
            <BotonEliminar accion={eliminarGasto.bind(null, id)} confirmar="¿Eliminar este gasto?" />
          </div>
        </>
      )}
    </div>
  );
}
