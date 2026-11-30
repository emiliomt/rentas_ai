import { notFound } from "next/navigation";
import { buscarSeccion, NAV_PORTAL } from "@/lib/secciones";

export default async function EnConstruccion({ params }: { params: Promise<{ seccion: string[] }> }) {
  const { seccion } = await params;
  const s = buscarSeccion(NAV_PORTAL, "portal", seccion);
  if (!s) notFound();
  return (
    <div>
      <h1 className="text-xl font-semibold">{s.etiqueta}</h1>
      <p className="mt-2 text-sm text-stone-600">En construcción — se entrega en el paso {s.paso}.</p>
    </div>
  );
}
