import type { Metadata } from "next";
import { formatFecha } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { CATEGORIAS } from "@/app/admin/gastos/campos";
import { decidirGasto } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Aprobar gasto", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Datos = {
  estado: "valida" | "usada" | "expirada" | "invalida"; decision?: string | null;
  gasto?: { concepto: string; monto: number; fecha: string; categoria: string; proveedor: string | null; propiedad: string; unidad: string; propietario: string };
};

/** Pantalla pública (sin sesión): el propietario aprueba o rechaza un gasto con su enlace de un solo uso. Un GET nunca decide. */
export default async function AprobarPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ err?: string }> }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  let datos: Datos = { estado: "invalida" };
  if (/^[0-9a-f]{64}$/.test(token)) {
    try {
      const { data } = await createAdminClient().rpc("get_expense_approval", { p_token: token });
      if (data) datos = data as Datos;
    } catch { /* sin configuración: se muestra como no válido */ }
  }

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <h1 className="mb-1 text-xl font-semibold text-anzu-700">Anzu Rentas</h1>
      <p className="mb-6 text-sm text-stone-600">Autorización de gasto</p>

      {datos.estado === "valida" && datos.gasto ? (
        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <p className="mb-3 text-sm text-stone-700">Hola {datos.gasto.propietario.split(" ")[0]}, este gasto en tu propiedad supera el monto que se cobra sin tu autorización.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm" data-testid="gasto">
            <dt className="text-stone-500">Propiedad</dt><dd>{datos.gasto.propiedad} · {datos.gasto.unidad}</dd>
            <dt className="text-stone-500">Concepto</dt><dd>{datos.gasto.concepto}</dd>
            <dt className="text-stone-500">Categoría</dt><dd>{CATEGORIAS[datos.gasto.categoria] ?? datos.gasto.categoria}</dd>
            {datos.gasto.proveedor ? <><dt className="text-stone-500">Proveedor</dt><dd>{datos.gasto.proveedor}</dd></> : null}
            <dt className="text-stone-500">Fecha</dt><dd>{formatFecha(datos.gasto.fecha)}</dd>
            <dt className="text-stone-500">Monto</dt><dd className="text-lg font-semibold">{formatMXN(datos.gasto.monto)}</dd>
          </dl>
          {sp.err ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo registrar tu decisión. Recarga la página; si el enlace ya se usó, no se puede cambiar.</p> : null}
          <form action={decidirGasto.bind(null, token)} className="mt-4 space-y-3">
            <label className="block text-sm">Comentario (opcional)
              <input name="nota" maxLength={500} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2" />
            </label>
            <div className="flex gap-2">
              <button name="decision" value="aprobar" className="flex-1 rounded-lg bg-anzu-600 px-4 py-2.5 text-sm font-medium text-white">Aprobar</button>
              <button name="decision" value="rechazar" className="flex-1 rounded-lg border border-red-300 px-4 py-2.5 text-sm font-medium text-red-700">Rechazar</button>
            </div>
            <p className="text-xs text-stone-500">Si lo rechazas, no se te cobrará en tu liquidación. Tu decisión queda registrada y el enlace solo se puede usar una vez.</p>
          </form>
        </section>
      ) : (
        <section className="rounded-xl border border-stone-200 bg-white p-4 text-sm" data-testid="estado-enlace">
          {datos.estado === "usada" ? (
            <p>{datos.decision === "aprobado" ? "Gracias: aprobaste este gasto." : datos.decision === "rechazado" ? "Listo: rechazaste este gasto y no se te cobrará." : "Este enlace ya no está vigente; tu administrador te enviará uno nuevo si hace falta."}</p>
          ) : datos.estado === "expirada" ? <p>Este enlace venció. Pide uno nuevo a tu administrador.</p>
            : <p>Este enlace no es válido.</p>}
        </section>
      )}
    </main>
  );
}
