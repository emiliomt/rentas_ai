import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { createClient } from "@/lib/supabase/server";
import { crearPropiedad } from "../actions";
import { camposPropiedad } from "../campos";

export const metadata = { title: "Nueva propiedad" };

export default async function NuevaPropiedad({ searchParams }: { searchParams: Promise<{ propietario?: string }> }) {
  const { propietario } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("propietarios").select("id, nombre").order("nombre");
  const opciones = (data ?? []).map((p) => ({ valor: p.id as string, etiqueta: p.nombre as string }));
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nueva propiedad" volverHref="/admin/propiedades" />
      <FormularioCrud campos={camposPropiedad(opciones)} valores={{ propietario_id: propietario ?? "" }}
        accion={crearPropiedad} guardar="Crear propiedad" cancelarHref="/admin/propiedades" />
    </div>
  );
}
