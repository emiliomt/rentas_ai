import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { createClient } from "@/lib/supabase/server";
import { crearUnidad } from "../actions";
import { camposUnidad } from "../campos";

export const metadata = { title: "Nueva unidad" };

export default async function NuevaUnidad({ searchParams }: { searchParams: Promise<{ propiedad?: string }> }) {
  const { propiedad } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("propiedades").select("id, nombre").order("nombre");
  const opciones = (data ?? []).map((p) => ({ valor: p.id as string, etiqueta: p.nombre as string }));
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nueva unidad" volverHref="/admin/unidades" />
      <FormularioCrud campos={camposUnidad(opciones, false)} valores={{ propiedad_id: propiedad ?? "", estado: "vacia" }}
        accion={crearUnidad} guardar="Crear unidad" cancelarHref="/admin/unidades" />
    </div>
  );
}
