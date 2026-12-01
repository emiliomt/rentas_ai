import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { cargarUnidades } from "@/lib/opciones";
import { createClient } from "@/lib/supabase/server";
import { crearIncidencia } from "../actions";
import { camposIncidencia } from "../campos";

export const metadata = { title: "Nueva incidencia" };

export default async function NuevaIncidencia({ searchParams }: { searchParams: Promise<{ unidad?: string }> }) {
  const { unidad } = await searchParams;
  const unidades = await cargarUnidades(await createClient());
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nueva incidencia" volverHref="/admin/incidencias" />
      <FormularioCrud campos={camposIncidencia({ unidades, edicion: false })} valores={{ unidad_id: unidad ?? "", prioridad: "media" }}
        accion={crearIncidencia} guardar="Registrar incidencia" cancelarHref="/admin/incidencias" />
    </div>
  );
}
