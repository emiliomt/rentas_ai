import Link from "next/link";
import { redirect } from "next/navigation";
import { RUTA_INICIO } from "@/domain/acceso";
import { getSesion } from "@/lib/auth";
import { cambiarPassword } from "./actions";
import { FormularioPassword } from "./formulario";

export const metadata = { title: "Mi cuenta" };

export default async function CuentaPage() {
  const sesion = await getSesion();
  if (!sesion) redirect("/login");
  return (
    <main className="mx-auto min-h-dvh max-w-sm px-4 py-8">
      <Link href={RUTA_INICIO[sesion.rol]} className="text-sm text-stone-500">← Volver</Link>
      <h1 className="mt-2 text-xl font-semibold">Mi cuenta</h1>
      <p className="mt-1 text-sm text-stone-600">{sesion.nombre} · {sesion.email}</p>
      <h2 className="mt-8 font-medium">Cambiar contraseña</h2>
      <div className="mt-3"><FormularioPassword accion={cambiarPassword} /></div>
    </main>
  );
}
