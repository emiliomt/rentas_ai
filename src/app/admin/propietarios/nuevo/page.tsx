import { Encabezado } from "@/components/crud/ui";
import { FormularioCrud } from "@/components/crud/formulario";
import { createClient } from "@/lib/supabase/server";
import { crearPropietario } from "../actions";
import { camposPropietario } from "../campos";

export const metadata = { title: "Nuevo propietario" };

export default async function NuevoPropietario() {
  const supabase = await createClient();
  const { data: cfg } = await supabase.from("configuracion").select("comision_default_pct").eq("id", 1).maybeSingle();
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nuevo propietario" volverHref="/admin/propietarios" />
      <FormularioCrud campos={camposPropietario} valores={{ tipo_comision: "porcentaje", comision_valor: String(cfg?.comision_default_pct ?? 5), comision_colocacion: "0" }}
        accion={crearPropietario} guardar="Crear propietario" cancelarHref="/admin/propietarios" />
    </div>
  );
}
