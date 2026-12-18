import Link from "next/link";
import { redirect } from "next/navigation";
import { RUTA_INICIO } from "@/domain/acceso";
import { cerrarSesion } from "@/app/login/actions";
import { getSesion } from "@/lib/auth";
import { cambiarPassword } from "./actions";
import { FormularioPassword } from "./formulario";

export const metadata = { title: "Mi cuenta" };

export default async function CuentaPage() {
  const sesion = await getSesion();
  if (!sesion) redirect("/login");
  return (
    <main className="mx-auto min-h-dvh max-w-sm px-4 py-8">
      {sesion.debeCambiarPassword ? null : <Link href={RUTA_INICIO[sesion.rol]} className="text-sm text-stone-500">← Volver</Link>}
      <h1 className="mt-2 text-xl font-semibold">Mi cuenta</h1>
      {sesion.debeCambiarPassword ? (
        <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Entraste con una contraseña temporal. Elige una nueva para continuar: es obligatorio y solo tú la sabrás.
        </p>
      ) : null}
      <p className="mt-1 text-sm text-stone-600">{sesion.nombre} · {sesion.email}</p>
      <h2 className="mt-8 font-medium">Cambiar contraseña</h2>
      <div className="mt-3"><FormularioPassword accion={cambiarPassword} /></div>
      <form action={cerrarSesion} className="mt-6"><button className="text-sm text-stone-500 underline">Cerrar sesión</button></form>
    </main>
  );
}
