import type { MessagingProvider, MensajeSaliente } from "./proveedor";

/** Lo mínimo del cliente de Supabase que usa el envío (facilita probarlo con un doble). */
export type RpcCliente = { rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> };

export type ResumenEnvio = { enviados: number; fallidos: number; omitidos: number; errores: string[] };

/**
 * Envía mensajes YA APROBADOS. Por cada uno: reserva (begin_message_send: nadie más lo está enviando), manda con el
 * proveedor y registra el resultado. Un mensaje que no está «aprobado» se omite: aquí nunca se salta la aprobación.
 * `admin` = cliente con service_role (solo servidor).
 */
export async function enviarAprobados(admin: RpcCliente, proveedor: MessagingProvider, ids: string[]): Promise<ResumenEnvio & { enviadosIds: string[] }> {
  const r: ResumenEnvio & { enviadosIds: string[] } = { enviados: 0, fallidos: 0, omitidos: 0, errores: [], enviadosIds: [] };
  for (const id of ids) {
    const { data, error } = await admin.rpc("begin_message_send", { p_id: id });
    if (error || !data) { r.omitidos++; if (error) r.errores.push(error.message); continue; }
    const m = data as Omit<MensajeSaliente, "id"> & { id: string };
    let res;
    try { res = await proveedor.enviar({ id: m.id, canal: m.canal, destinatario: m.destinatario, plantilla: m.plantilla, variables: m.variables ?? {}, cuerpo: m.cuerpo }); }
    catch (e) { res = { ok: false as const, error: e instanceof Error ? e.message : "Error desconocido al enviar" }; }
    if (res.ok) {
      const { error: e } = await admin.rpc("mark_message_sent", { p_id: id, p_proveedor: res.proveedor, p_proveedor_msg_id: res.idProveedor });
      if (e) { r.errores.push(e.message); r.fallidos++; } else { r.enviados++; r.enviadosIds.push(id); }
    } else {
      await admin.rpc("mark_message_failed", { p_id: id, p_error: res.error });
      r.fallidos++; r.errores.push(res.error);
    }
  }
  return r;
}
