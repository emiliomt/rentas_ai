import { renderToBuffer } from "@react-pdf/renderer";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSesion } from "@/lib/auth";
import { nombreSeguro } from "@/lib/archivos-puro";
import { hoyMx } from "@/lib/dates";
import { cargarEstadoCuenta } from "@/lib/liquidaciones";
import { EstadoCuentaPdf } from "@/lib/pdf/estado-cuenta";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Estado de cuenta en PDF. Sirve a admin (borradores y pagadas) y, en el portal, al propietario de la liquidación
 * (solo pagadas): lo decide RLS al leer, no esta ruta. Sin sesión, el middleware ya redirige a /login.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) return new NextResponse("No encontrado", { status: 404 });
  if (!(await getSesion())) return new NextResponse("No autorizado", { status: 401 });

  const supabase = await createClient();
  const ec = await cargarEstadoCuenta(supabase, id);
  if (!ec) return new NextResponse("No encontrado", { status: 404 }); // inexistente o sin permiso: misma respuesta

  const buffer = await renderToBuffer(<EstadoCuentaPdf ec={ec} generado={hoyMx()} />);
  const nombre = `estado-de-cuenta-${nombreSeguro(ec.propietario.nombre)}-${ec.liquidacion.periodo.slice(0, 7)}${ec.liquidacion.estado === "borrador" ? "-borrador" : ""}.pdf`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${nombre}"`,
      "cache-control": "private, no-store",
    },
  });
}
