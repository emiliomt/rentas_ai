import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { crearInquilino } from "../actions";
import { camposInquilino } from "../campos";

export const metadata = { title: "Nuevo inquilino" };

export default function NuevoInquilino() {
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Nuevo inquilino" volverHref="/admin/inquilinos" />
      <FormularioCrud campos={camposInquilino(false)} accion={crearInquilino} guardar="Crear inquilino" cancelarHref="/admin/inquilinos" />
    </div>
  );
}
