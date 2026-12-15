import type { SupabaseClient } from "@supabase/supabase-js";
import { errorDeFuncion } from "./cargos-supabase";
import type { EstadoMensaje, Mensaje, MensajeParaEnviar, RepoMensajes } from "./mensajes-tipos";

type Fila = {
  id: string; canal: "whatsapp"; destinatario: string; destinatario_nombre: string | null; plantilla: string; variables: Record<string, unknown>; cuerpo: string;
  estado: EstadoMensaje; creado_por: "agent" | "human"; creado_por_id: string; aprobado_por: string | null; aprobado_at: string | null; enviado_at: string | null;
  contract_id: string | null; cargo_id: string | null; dedupe_key: string | null; proveedor: string | null; proveedor_msg_id: string | null; error: string | null;
  intentos: number; motivo_descarte: string | null; created_at: string;
};
const COLS = "id, canal, destinatario, destinatario_nombre, plantilla, variables, cuerpo, estado, creado_por, creado_por_id, aprobado_por, aprobado_at, enviado_at, contract_id, cargo_id, dedupe_key, proveedor, proveedor_msg_id, error, intentos, motivo_descarte, created_at";
const aMensaje = (f: Fila): Mensaje => ({
  id: f.id, canal: f.canal, destinatario: f.destinatario, destinatarioNombre: f.destinatario_nombre, plantilla: f.plantilla, variables: f.variables, cuerpo: f.cuerpo,
  estado: f.estado, creadoPor: f.creado_por, creadoPorId: f.creado_por_id, aprobadoPor: f.aprobado_por, aprobadoEn: f.aprobado_at, enviadoEn: f.enviado_at,
  contratoId: f.contract_id, cargoId: f.cargo_id, dedupeKey: f.dedupe_key, proveedor: f.proveedor, proveedorMsgId: f.proveedor_msg_id, error: f.error,
  intentos: f.intentos, motivoDescarte: f.motivo_descarte, creadoEn: f.created_at,
});

/**
 * Actual. Lectura bajo RLS (solo administradores). Las operaciones del servidor (`comenzarEnvio`, `marcarEnviado`, `marcarFallido`)
 * requieren un cliente con `service_role`: la app lo crea solo en el servidor.
 */
export function repositorioMensajesSupabase(sb: SupabaseClient): RepoMensajes {
  async function rpc(nombre: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw errorDeFuncion(error);
    return data;
  }
  return {
    async listar(_a, filtro) {
      let q = sb.from("outbound_messages").select(COLS).order("created_at", { ascending: false });
      if (filtro?.estado) q = q.eq("estado", filtro.estado);
      const { data, error } = await q;
      if (error) throw errorDeFuncion(error);
      return ((data ?? []) as unknown as Fila[]).map(aMensaje).sort((x, y) => y.creadoEn.localeCompare(x.creadoEn) || x.id.localeCompare(y.id));
    },
    async obtener(_a, id) {
      const { data, error } = await sb.from("outbound_messages").select(COLS).eq("id", id).maybeSingle();
      if (error) throw errorDeFuncion(error);
      return data ? aMensaje(data as unknown as Fila) : null;
    },
    async encolar(q, d, minutos = null) {
      return (await rpc("queue_message", {
        p_destinatario: d.destinatario, p_plantilla: d.plantilla, p_cuerpo: d.cuerpo, p_variables: d.variables ?? {}, p_contract_id: d.contratoId ?? null,
        p_cargo_id: d.cargoId ?? null, p_dedupe_key: d.dedupeKey ?? null, p_destinatario_nombre: d.destinatarioNombre ?? null, p_actor_id: q.id, p_minutes: minutos,
      })) as string;
    },
    async aprobar(q, ids) { return Number(await rpc("approve_messages", { p_ids: ids, p_actor_id: q.id })); },
    async descartar(q, id, motivo = null) { await rpc("discard_message", { p_id: id, p_motivo: motivo, p_actor_id: q.id }); },
    async reintentar(q, id) { await rpc("retry_message", { p_id: id, p_actor_id: q.id }); },
    async marcarEnviadoManual(q, id) { await rpc("mark_message_sent_manually", { p_id: id, p_actor_id: q.id }); },
    async comenzarEnvio(id): Promise<MensajeParaEnviar | null> {
      const j = (await rpc("begin_message_send", { p_id: id })) as Record<string, unknown> | null;
      return j ? { id: j.id as string, canal: "whatsapp", destinatario: j.destinatario as string, plantilla: j.plantilla as string, variables: (j.variables as Record<string, unknown>) ?? {}, cuerpo: j.cuerpo as string, cargoId: (j.cargo_id as string | null) ?? null, contratoId: (j.contract_id as string | null) ?? null } : null;
    },
    async marcarEnviado(_s, id, proveedor, proveedorMsgId = null) { await rpc("mark_message_sent", { p_id: id, p_proveedor: proveedor, p_proveedor_msg_id: proveedorMsgId }); },
    async marcarFallido(_s, id, error) { await rpc("mark_message_failed", { p_id: id, p_error: error }); },
  };
}
