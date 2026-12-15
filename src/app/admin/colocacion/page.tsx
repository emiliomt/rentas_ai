import Link from "next/link";
import { ETIQUETA_ETAPA, TONO_ETAPA, type Etapa } from "@/domain/colocacion";
import { BotonAccion } from "@/components/crud/acciones-pendientes";
import { FormularioCrud } from "@/components/crud/formulario";
import { Encabezado, Insignia } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";
import { CAMPOS_APLICANTE_NUEVO } from "./campos";
import { crearAplicante, iniciarColocacion, terminarColocacion } from "./actions";

export const metadata = { title: "Colocación" };

type Rel<T> = T | T[] | null;
type UnidadFila = { id: string; identificador: string; estado: string; propiedades: Rel<{ nombre: string }> };
type AplicanteFila = { id: string; unidad_id: string; nombre: string; etapa: string; telefono: string | null; created_at: string };

const nombreUnidad = (u: UnidadFila) => `${un(u.propiedades)?.nombre ?? "—"} · ${u.identificador}`;
const ORDEN = Object.fromEntries((["evaluacion", "documentos", "prospecto", "aprobado", "contrato", "entregado", "rechazado"] as Etapa[]).map((e, i) => [e, i]));

export default async function ColocacionPage() {
  const supabase = await createClient();
  const [enCol, vacias, aplicantes] = await Promise.all([
    supabase.from("unidades").select("id, identificador, estado, propiedades(nombre)").eq("estado", "en_colocacion").order("identificador"),
    supabase.from("unidades").select("id, identificador, estado, propiedades(nombre)").eq("estado", "vacia").order("identificador"),
    supabase.from("applicants").select("id, unidad_id, nombre, etapa, telefono, created_at").order("created_at"),
  ]);
  const hayError = [enCol, vacias, aplicantes].some((r) => r.error);
  const unidades = ((enCol.data ?? []) as unknown as UnidadFila[]);
  const libres = ((vacias.data ?? []) as unknown as UnidadFila[]);
  const porUnidad = new Map<string, AplicanteFila[]>();
  for (const a of (aplicantes.data ?? []) as unknown as AplicanteFila[]) porUnidad.set(a.unidad_id, [...(porUnidad.get(a.unidad_id) ?? []), a]);

  return (
    <div className="max-w-3xl">
      <Encabezado titulo="Colocación de inquilinos" />
      <p className="mb-4 text-sm text-stone-600">
        Unidades que se están promoviendo. Cada aplicante pasa por documentos y evaluación; las reglas son una guía y
        <strong> la decisión final la toma una persona</strong> (queda registrada). No se usan edad, estado civil, hijos ni nacionalidad.
      </p>
      {hayError ? <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo cargar todo. Recarga la página (¿se aplicó la migración 17?).</p> : null}

      {unidades.length === 0 && !hayError ? <p className="rounded-xl border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">Ninguna unidad está en colocación. Inicia una desde las unidades vacías de abajo.</p> : null}

      <div className="space-y-5">
        {unidades.map((u) => {
          const lista = (porUnidad.get(u.id) ?? []).sort((a, b) => (ORDEN[a.etapa] ?? 9) - (ORDEN[b.etapa] ?? 9) || a.created_at.localeCompare(b.created_at));
          return (
            <section key={u.id} aria-label={nombreUnidad(u)} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold"><Link href={`/admin/unidades/${u.id}`} className="hover:underline">{nombreUnidad(u)}</Link> <Insignia tono="azul">En colocación</Insignia></h2>
              </div>
              {lista.length ? (
                <ul className="mt-3 divide-y divide-stone-200 rounded-lg border border-stone-200">
                  {lista.map((a) => (
                    <li key={a.id}>
                      <Link href={`/admin/colocacion/${a.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 active:bg-stone-50">
                        <span className="min-w-0"><span className="block truncate font-medium">{a.nombre}</span>{a.telefono ? <span className="block truncate text-sm text-stone-500">{a.telefono}</span> : null}</span>
                        <Insignia tono={TONO_ETAPA[a.etapa as Etapa] ?? "gris"}>{ETIQUETA_ETAPA[a.etapa as Etapa] ?? a.etapa}</Insignia>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-sm text-stone-500">Todavía no hay aplicantes.</p>}

              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium text-anzu-700">Agregar aplicante</summary>
                <div className="mt-3"><FormularioCrud prefijoId={`nuevo-${u.id}`} campos={CAMPOS_APLICANTE_NUEVO} accion={crearAplicante.bind(null, u.id)} guardar="Agregar" cancelarHref="/admin/colocacion" /></div>
              </details>
              {lista.length === 0 ? (
                <div className="mt-3"><BotonAccion accion={terminarColocacion.bind(null, u.id)} etiqueta="Terminar colocación (volver a vacía)" confirmar="¿Terminar la colocación de esta unidad?" /></div>
              ) : null}
            </section>
          );
        })}
      </div>

      <section className="mt-8">
        <h2 className="mb-2 font-semibold">Unidades vacías</h2>
        {libres.length ? (
          <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {libres.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span>{nombreUnidad(u)}</span>
                <BotonAccion accion={iniciarColocacion.bind(null, u.id)} etiqueta="Iniciar colocación" />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-stone-500">No hay unidades vacías.</p>}
      </section>
    </div>
  );
}
