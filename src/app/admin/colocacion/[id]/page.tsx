import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  ETIQUETA_DOCUMENTO, ETIQUETA_ETAPA, leerDocumentos, leerEvaluacion, resumenEvaluacion, TONO_ETAPA, type Etapa, type Evaluacion,
} from "@/domain/colocacion";
import { BotonAccion, FormularioMotivo } from "@/components/crud/acciones-pendientes";
import { FormularioCrud } from "@/components/crud/formulario";
import { Aviso, Encabezado, Insignia } from "@/components/crud/ui";
import { urlFirmada } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { formatFecha, hoyMx, sumarMeses } from "@/lib/dates";
import { formatMXN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { decidir, guardarAplicante, marcarEntregado, moverEtapa, quitarDocumento, subirDocumento, convertirEnContrato } from "../actions";
import { CAMPOS_APLICANTE, CAMPOS_DOCUMENTO, CAMPOS_MOTIVO_APROBAR, camposConversion, valoresAplicante } from "../campos";

export const metadata = { title: "Aplicante" };

const COLUMNAS = "id, unidad_id, etapa, nombre, telefono, email, renta_propuesta, ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias, documentos, notas, decidido_por, decidido_at, decision_motivo, evaluacion_al_decidir, inquilino_id, contrato_id";

function Checklist({ evaluacion, titulo }: { evaluacion: Evaluacion; titulo: string }) {
  return (
    <section aria-label={titulo} className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{titulo}</h2>
        <Insignia tono={evaluacion.cumpleTodo ? "verde" : "ambar"}>{resumenEvaluacion(evaluacion)}</Insignia>
      </div>
      <ul className="mt-3 divide-y divide-stone-200">
        {evaluacion.reglas.map((r) => (
          <li key={r.clave} data-regla={r.clave} data-cumple={r.activa ? String(r.cumple) : "inactiva"} className="flex items-start justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block font-medium">{r.regla}</span>
              <span className="block text-sm text-stone-500">{r.requisito}</span>
              <span className="block text-sm text-stone-600">{r.detalle}</span>
            </span>
            {r.activa ? <Insignia tono={r.cumple ? "verde" : "rojo"}>{r.cumple ? "Cumple" : "No cumple"}</Insignia> : <Insignia>No se exige</Insignia>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function AplicantePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: a } = await supabase.from("applicants").select(`${COLUMNAS}, unidades(identificador, propiedades(nombre))`).eq("id", id).maybeSingle();
  if (!a) notFound();
  const etapa = a.etapa as Etapa;
  const unidad = un(a.unidades as unknown as { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null);
  const nombreUnidad = `${un(unidad?.propiedades)?.nombre ?? "—"} · ${unidad?.identificador ?? ""}`;
  const editable = ["prospecto", "documentos", "evaluacion"].includes(etapa);

  const { data: evalRaw } = await supabase.rpc("evaluate_applicant", { p_id: id });
  const evaluacion = leerEvaluacion(evalRaw);
  const alDecidir = leerEvaluacion(a.evaluacion_al_decidir);

  const docs = leerDocumentos(a.documentos);
  const urls = await Promise.all(docs.map((d) => urlFirmada(supabase, "inquilinos", d.path)));
  const hoy = hoyMx();
  const renta = a.renta_propuesta != null ? String(a.renta_propuesta) : "";

  return (
    <div className="max-w-2xl space-y-5">
      <Encabezado titulo={a.nombre} volverHref="/admin/colocacion" />
      <p className="-mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <Link href={`/admin/unidades/${a.unidad_id}`} className="underline">{nombreUnidad}</Link>
        <Insignia tono={TONO_ETAPA[etapa] ?? "gris"}>{ETIQUETA_ETAPA[etapa] ?? etapa}</Insignia>
        {a.renta_propuesta != null ? <span>· Renta propuesta {formatMXN(Number(a.renta_propuesta))}</span> : null}
      </p>

      {editable ? (
        <div className="flex flex-wrap gap-2" aria-label="Etapa">
          {(["prospecto", "documentos", "evaluacion"] as const).filter((e) => e !== etapa).map((e) => (
            <BotonAccion key={e} accion={moverEtapa.bind(null, id, e)} etiqueta={`Mover a ${ETIQUETA_ETAPA[e].toLowerCase()}`} />
          ))}
        </div>
      ) : null}

      {evaluacion && editable ? <Checklist evaluacion={evaluacion} titulo="Checklist de evaluación" /> : null}
      {alDecidir && !editable ? <Checklist evaluacion={alDecidir} titulo="Checklist al momento de decidir" /> : null}

      {etapa === "evaluacion" ? (
        <section aria-label="Decisión" className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="font-semibold">Decisión</h2>
          <p className="mb-3 text-sm text-stone-600">Las reglas son una guía. Aprobar o rechazar lo decide una persona y queda en el registro de acciones.</p>
          {evaluacion && !evaluacion.cumpleTodo ? <div className="mb-3"><Aviso>No cumple todas las reglas: para aprobar escribe por qué se aprueba de todos modos.</Aviso></div> : null}
          <FormularioCrud prefijoId="aprobar" campos={CAMPOS_MOTIVO_APROBAR} accion={decidir.bind(null, id, "aprobado")} guardar="Aprobar aplicante" cancelarHref={`/admin/colocacion/${id}`} />
          <div className="mt-4 border-t border-stone-200 pt-4">
            <FormularioMotivo accion={decidir.bind(null, id, "rechazado")} etiqueta="Rechazar" placeholder="Motivo del rechazo" />
          </div>
        </section>
      ) : null}

      {["aprobado", "rechazado", "contrato", "entregado"].includes(etapa) && a.decidido_at ? (
        <p className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
          {etapa === "rechazado" ? "Rechazado" : "Aprobado"} por una persona administradora el {formatFecha(String(a.decidido_at).slice(0, 10))}.
          {a.decision_motivo ? <> Motivo: <em>{a.decision_motivo}</em></> : null}
        </p>
      ) : null}

      {etapa === "aprobado" ? (
        <section aria-label="Pasar a contrato" className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="font-semibold">Pasar a contrato</h2>
          <p className="mb-3 text-sm text-stone-600">Crea el inquilino y un contrato en <strong>borrador</strong> con estos términos. El contrato se activa desde Contratos.</p>
          <FormularioCrud prefijoId="convertir" campos={camposConversion()} guardar="Crear inquilino y contrato" cancelarHref={`/admin/colocacion/${id}`}
            valores={{ renta_mensual: renta, deposito: renta, dia_pago: "1", fecha_inicio: hoy, fecha_fin: sumarMeses(hoy, 12) }}
            accion={convertirEnContrato.bind(null, id)} />
        </section>
      ) : null}

      {etapa === "contrato" || etapa === "entregado" ? (
        <section aria-label="Contrato" className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
          <h2 className="font-semibold">Contrato</h2>
          <p className="mt-1">
            {a.contrato_id ? <Link href={`/admin/contratos/${a.contrato_id}`} className="text-anzu-700 underline">Ver contrato</Link> : null}
            {a.inquilino_id ? <> · <Link href={`/admin/inquilinos/${a.inquilino_id}`} className="text-anzu-700 underline">Ver inquilino</Link></> : null}
          </p>
          {etapa === "contrato" ? (
            <div className="mt-3">
              <p className="mb-2 text-stone-600">Cuando el contrato esté activo y se entreguen las llaves, registra la entrega.</p>
              <BotonAccion accion={marcarEntregado.bind(null, id)} etiqueta="Registrar entrega de la unidad" confirmar="¿Registrar la entrega? El contrato debe estar activo." />
            </div>
          ) : <p className="mt-1 text-stone-600">Unidad entregada.</p>}
        </section>
      ) : null}

      <section aria-label="Documentos" className="rounded-xl border border-stone-200 bg-white p-4">
        <h2 className="font-semibold">Documentos</h2>
        {docs.length ? (
          <ul className="mt-3 divide-y divide-stone-200">
            {docs.map((d, i) => (
              <li key={d.path} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0">
                  <span className="block font-medium">{ETIQUETA_DOCUMENTO[d.tipo as keyof typeof ETIQUETA_DOCUMENTO] ?? d.tipo}</span>
                  <span className="block truncate text-sm text-stone-500">
                    {urls[i] ? <a href={urls[i]!} target="_blank" rel="noopener noreferrer" className="text-anzu-700 underline">{d.nombre}</a> : d.nombre}
                    {d.subidoAt ? ` · ${formatFecha(d.subidoAt.slice(0, 10))}` : ""}
                  </span>
                </span>
                {editable ? <BotonAccion accion={quitarDocumento.bind(null, id, d.path)} etiqueta="Quitar" confirmar="¿Quitar este documento?" /> : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-stone-500">Sin documentos.</p>}
        <p className="mt-2 text-xs text-stone-500">Los archivos viven en un almacenamiento privado; los enlaces son temporales (5 minutos).</p>
        {editable ? (
          <div className="mt-3"><FormularioCrud prefijoId="doc" campos={CAMPOS_DOCUMENTO} accion={subirDocumento.bind(null, id)} guardar="Subir documento" cancelarHref={`/admin/colocacion/${id}`} /></div>
        ) : null}
      </section>

      {editable ? (
        <section aria-label="Datos del aplicante" className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="mb-3 font-semibold">Datos del aplicante</h2>
          <FormularioCrud prefijoId="datos" campos={CAMPOS_APLICANTE} valores={valoresAplicante(a as Record<string, unknown>)} accion={guardarAplicante.bind(null, id)} cancelarHref="/admin/colocacion" />
        </section>
      ) : null}
    </div>
  );
}
