import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonEliminar } from "@/components/crud/eliminar";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado } from "@/components/crud/ui";
import { valoresDeFila } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { actualizarPropietario, eliminarPropietario } from "../actions";
import { crearAcceso, restablecerAcceso, revocarAcceso } from "../acceso-actions";
import { camposPropietario, CLAVES_PROPIETARIO } from "../campos";
import { AccesoPortal } from "./acceso";

export const metadata = { title: "Propietario" };

export default async function EditarPropietario({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: p } = await supabase.from("propietarios").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  const { data: perfil } = await supabase.from("profiles").select("id").eq("propietario_id", id).maybeSingle();

  return (
    <div className="max-w-2xl">
      <Encabezado titulo={p.nombre} volverHref="/admin/propietarios" />
      <FormularioCrud campos={camposPropietario} valores={valoresDeFila(p, CLAVES_PROPIETARIO)}
        accion={actualizarPropietario.bind(null, id)} cancelarHref="/admin/propietarios" />
      <AccesoPortal correoAcceso={perfil ? p.email : null}
        crear={crearAcceso.bind(null, id)} restablecer={restablecerAcceso.bind(null, id)} revocar={revocarAcceso.bind(null, id)} />
      <div className="mt-8 border-t border-stone-200 pt-6">
        <BotonEliminar accion={eliminarPropietario.bind(null, id)} confirmar={`¿Eliminar a ${p.nombre}? Esta acción no se puede deshacer.`} />
      </div>
    </div>
  );
}
