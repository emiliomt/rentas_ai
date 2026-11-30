import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { hoyMx } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { crearContrato } from "../actions";
import { camposContrato } from "../campos";
import { cargarOpciones } from "../opciones";

export const metadata = { title: "Nuevo contrato" };

export default async function NuevoContrato({ searchParams }: { searchParams: Promise<{ unidad?: string; inquilino?: string }> }) {
  const { unidad, inquilino } = await searchParams;
  const supabase = await createClient();
  const { unidades, inquilinos } = await cargarOpciones(supabase);
  const inicio = hoyMx();
  const fin = `${Number(inicio.slice(0, 4)) + 1}${inicio.slice(4)}`; // un año después (ajustable)
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nuevo contrato" volverHref="/admin/contratos" />
      <FormularioCrud campos={camposContrato({ unidades, inquilinos, edicion: false })}
        valores={{ unidad_id: unidad ?? "", inquilino_id: inquilino ?? "", deposito: "0", estado: "borrador", fecha_inicio: inicio, fecha_fin: fin }}
        accion={crearContrato} guardar="Crear contrato" cancelarHref="/admin/contratos" />
    </div>
  );
}
