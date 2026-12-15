import type { SupabaseClient } from "@supabase/supabase-js";
import { leerDocumentos, leerEvaluacion, type Etapa } from "@/domain/colocacion";
import { errorDeFuncion } from "./cargos-supabase";
import { ErrorNegocio } from "./cluster-tipos";
import { aCentavos, deCentavos } from "./transformar";
import type { Aplicante, BuroResultado, RepoColocacion } from "./colocacion-tipos";

type Fila = {
  id: string; unidad_id: string; etapa: Etapa; nombre: string; telefono: string | null; email: string | null; renta_propuesta: number | string | null;
  ingreso_mensual_declarado: number | string | null; ingreso_verificado: boolean; empleador: string | null; antiguedad_meses: number | null; buro_resultado: BuroResultado | null;
  referencias: Record<string, unknown>[] | null; documentos: unknown; notas: string | null; decidido_por: string | null; decidido_at: string | null;
  decision_motivo: string | null; evaluacion_al_decidir: unknown; inquilino_id: string | null; contrato_id: string | null;
};
const COLS = "id, unidad_id, etapa, nombre, telefono, email, renta_propuesta, ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias, documentos, notas, decidido_por, decidido_at, decision_motivo, evaluacion_al_decidir, inquilino_id, contrato_id";
const m = (x: number | string | null) => (x == null ? null : deCentavos(aCentavos(x)));
const aAplicante = (f: Fila): Aplicante => ({
  id: f.id, unidadId: f.unidad_id, etapa: f.etapa, nombre: f.nombre, telefono: f.telefono, email: f.email, rentaPropuesta: m(f.renta_propuesta),
  ingresoMensualDeclarado: m(f.ingreso_mensual_declarado), ingresoVerificado: f.ingreso_verificado, empleador: f.empleador, antiguedadMeses: f.antiguedad_meses,
  buroResultado: f.buro_resultado, referencias: f.referencias ?? [], documentos: leerDocumentos(f.documentos), notas: f.notas, decididoPor: f.decidido_por,
  decididoEn: f.decidido_at, decisionMotivo: f.decision_motivo, evaluacionAlDecidir: leerEvaluacion(f.evaluacion_al_decidir), inquilinoId: f.inquilino_id, contratoId: f.contrato_id,
});

/** Actual: solo administradores (RLS); toda escritura por las funciones SQL (que rechazan a agentes y a service_role). */
export function repositorioColocacionSupabase(sb: SupabaseClient): RepoColocacion {
  async function rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return data;
  }
  return {
    async listar(_a, filtro) {
      let q = sb.from("applicants").select(COLS).order("created_at", { ascending: false });
      if (filtro?.unidadId) q = q.eq("unidad_id", filtro.unidadId);
      if (filtro?.etapa) q = q.eq("etapa", filtro.etapa);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as Fila[]).map(aAplicante);
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("applicants").select(COLS).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aAplicante(data as unknown as Fila) : null;
    },
    async evaluar(_a, id) {
      const e = leerEvaluacion(await rpc("evaluate_applicant", { p_id: id }));
      if (!e) throw new ErrorNegocio("datos_invalidos", "La evaluación no tiene el formato esperado");
      return e;
    },
    async fijarColocacion(q, unidadId, activa) { await rpc("set_unit_placement", { p_unidad: unidadId, p_activa: activa, p_actor_id: q.id }); },
    async crear(q, d) {
      return (await rpc("create_applicant", { p_unidad: d.unidadId, p_nombre: d.nombre, p_telefono: d.telefono ?? null, p_email: d.email ?? null, p_renta_propuesta: d.rentaPropuesta ?? null, p_actor_id: q.id })) as string;
    },
    async actualizar(q, id, datos) { await rpc("update_applicant", { p_id: id, p_datos: datos, p_actor_id: q.id }); },
    async moverEtapa(q, id, etapa) { await rpc("set_applicant_stage", { p_id: id, p_etapa: etapa, p_actor_id: q.id }); },
    async agregarDocumento(q, id, d) { await rpc("add_applicant_document", { p_id: id, p_tipo: d.tipo, p_path: d.path, p_nombre: d.nombre ?? null, p_actor_id: q.id }); },
    async quitarDocumento(q, id, path) { return ((await rpc("remove_applicant_document", { p_id: id, p_path: path, p_actor_id: q.id })) as string | null) ?? null; },
    async decidir(q, id, decision, motivo = null) { await rpc("decide_applicant", { p_id: id, p_decision: decision, p_motivo: motivo, p_actor_id: q.id }); },
    async convertirAContrato(q, id, d) {
      const j = (await rpc("convert_applicant_to_contract", {
        p_id: id, p_renta: d.renta, p_deposito: d.deposito, p_dia_pago: d.diaPago, p_fecha_inicio: d.fechaInicio, p_fecha_fin: d.fechaFin, p_actor_id: q.id,
      })) as { inquilino_id: string; contrato_id: string };
      return { inquilinoId: j.inquilino_id, contratoId: j.contrato_id };
    },
    async marcarEntregado(q, id) { await rpc("mark_applicant_delivered", { p_id: id, p_actor_id: q.id }); },
  };
}
