import { requireAdmin } from "@/lib/auth";

export const metadata = { title: "Resumen" };

export default async function AdminHome() {
  const sesion = await requireAdmin();
  return (
    <div>
      <h1 className="text-xl font-semibold">Hola, {sesion.nombre}</h1>
      <p className="mt-2 text-sm text-stone-600">
        Sesión de administrador activa. El dashboard (rentas esperadas vs cobradas, morosos, vencimientos) llega en el paso 4.
      </p>
    </div>
  );
}
