import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { hoyMx } from "@/lib/dates";
import { cargarUnidades } from "@/lib/opciones";
import { createClient } from "@/lib/supabase/server";
import { crearGasto } from "../actions";
import { camposGasto } from "../campos";

export const metadata = { title: "Nuevo gasto" };

export default async function NuevoGasto({ searchParams }: { searchParams: Promise<{ unidad?: string }> }) {
  const { unidad } = await searchParams;
  const hoy = hoyMx();
  const unidades = await cargarUnidades(await createClient());
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nuevo gasto" volverHref="/admin/gastos" />
      <FormularioCrud campos={camposGasto({ unidades, hoy, edicion: false })}
        valores={{ unidad_id: unidad ?? "", fecha: hoy, categoria: "mantenimiento", cobrar_a_propietario: "on" }}
        accion={crearGasto} guardar="Guardar gasto" cancelarHref="/admin/gastos" />
    </div>
  );
}
