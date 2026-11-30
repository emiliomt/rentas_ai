import { notFound } from "next/navigation";
import { buscarSeccion, NAV_ADMIN } from "@/lib/secciones";

// Marcador temporal: las pantallas reales (rutas más específicas) lo reemplazan en pasos 3–5.
export default async function EnConstruccion({ params }: { params: Promise<{ seccion: string[] }> }) {
  const { seccion } = await params;
  const s = buscarSeccion(NAV_ADMIN, "admin", seccion);
  if (!s) notFound();
  return (
    <div>
      <h1 className="text-xl font-semibold">{s.etiqueta}</h1>
      <p className="mt-2 text-sm text-stone-600">En construcción — se entrega en el paso {s.paso}.</p>
    </div>
  );
}
