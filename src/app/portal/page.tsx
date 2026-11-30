import { requirePropietario } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Mis unidades" };

const ESTADO: Record<string, string> = { rentada: "Rentada", vacia: "Vacía", mantenimiento: "En mantenimiento" };

export default async function PortalHome() {
  const sesion = await requirePropietario();
  const supabase = await createClient(); // sesión del propietario → RLS limita a lo suyo
  const { data: propiedades, error } = await supabase
    .from("propiedades")
    .select("id, nombre, ciudad, unidades(id, identificador, estado)")
    .order("nombre");

  return (
    <div>
      <h1 className="text-xl font-semibold">Hola, {sesion.nombre}</h1>
      <p className="mt-1 text-sm text-stone-600">Estas son tus propiedades. El detalle completo llega en el paso 6.</p>
      {error ? <p role="alert" className="mt-4 text-sm text-red-700">No pudimos cargar tus propiedades.</p> : null}
      <div className="mt-4 space-y-4">
        {propiedades?.map((p) => (
          <section key={p.id} className="rounded-xl border border-stone-200 bg-white p-4">
            <h2 className="font-medium">{p.nombre}</h2>
            <p className="text-sm text-stone-500">{p.ciudad}</p>
            <ul className="mt-3 space-y-1 text-sm">
              {p.unidades.map((u) => (
                <li key={u.id} className="flex justify-between"><span>{u.identificador}</span><span className="text-stone-600">{ESTADO[u.estado] ?? u.estado}</span></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
