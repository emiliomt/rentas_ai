import { renderToBuffer } from "@react-pdf/renderer";
import { NextResponse } from "next/server";
import { nombreSeguro } from "@/lib/archivos-puro";
import { hoyMx } from "@/lib/dates";
import { secretoEnlaces, verificarEnlaceEstadoCuenta } from "@/lib/enlaces";
import { cargarEstadoCuenta } from "@/lib/liquidaciones";
import { EstadoCuentaPdf } from "@/lib/pdf/estado-cuenta";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Estado de cuenta en PDF por enlace firmado (para el mensaje al propietario; abre sin iniciar sesión).
 * El token lo firma la app con LINK_SIGNING_SECRET y caduca; solo se sirven liquidaciones pagadas. Toda falla responde igual (404).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const secreto = secretoEnlaces();
  const id = secreto ? verificarEnlaceEstadoCuenta(secreto, token) : null;
  const noEncontrado = () => new NextResponse("Enlace no válido o vencido", { status: 404, headers: { "cache-control": "no-store" } });
  if (!id) return noEncontrado();

  let admin;
  try { admin = createAdminClient(); } catch { return noEncontrado(); }
  const ec = await cargarEstadoCuenta(admin, id);
  if (!ec || ec.liquidacion.estado !== "pagada") return noEncontrado();

  const buffer = await renderToBuffer(<EstadoCuentaPdf ec={ec} generado={hoyMx()} />);
  const nombre = `estado-de-cuenta-${nombreSeguro(ec.propietario.nombre)}-${ec.liquidacion.periodo.slice(0, 7)}.pdf`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${nombre}"`,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
