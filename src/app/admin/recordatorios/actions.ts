"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { telefonoWhatsApp } from "@/domain/recordatorios";
import { requireAdmin } from "@/lib/auth";
import { cargarRecordatorios, claveRecordatorio, textoRecordatorio } from "@/lib/recordatorios";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enviarAprobados } from "@/services/mensajeria/enviar";
import { obtenerProveedorMensajeria } from "@/services/mensajeria";

const TIPOS = z.enum(["aviso_previo", "vence_hoy", "atrasado"]);
const guid = z.guid();

/** Marca que el recordatorio de hoy ya se envió (a mano, por WhatsApp). Idempotente; suma al contador del cargo. */
export async function marcarEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!guid.safeParse(cargoId).success || !t.success) return;
  const { error } = await (await createClient()).rpc("register_reminder_sent", { p_cargo_id: cargoId, p_tipo: t.data });
  if (error) console.error("[recordatorios] register_reminder_sent falló", error.code, error.message);
  revalidatePath("/admin/recordatorios");
}

export async function deshacerEnviado(cargoId: string, tipo: string): Promise<void> {
  await requireAdmin();
  const t = TIPOS.safeParse(tipo);
  if (!guid.safeParse(cargoId).success || !t.success) return;
  const { error } = await (await createClient()).rpc("undo_reminder_sent", { p_cargo_id: cargoId, p_tipo: t.data });
  if (error) console.error("[recordatorios] undo_reminder_sent falló", error.code, error.message);
  revalidatePath("/admin/recordatorios");
}

const volver = (ok: string, extra = "") => { revalidatePath("/admin/recordatorios"); redirect(`/admin/recordatorios?ok=${ok}${extra}`); };

/** Pasa a la bandeja el recordatorio sugerido de hoy (uno, o todos si cargoId es null). Quedan como BORRADOR. */
export async function crearBorradores(cargoId: string | null, tipo: string | null): Promise<void> {
  await requireAdmin();
  const supabase = await createClient();
  const { hoy, lista, datosPago, error } = await cargarRecordatorios(supabase);
  if (error) return volver("error");
  let creados = 0, sinTelefono = 0;
  for (const r of lista) {
    if (cargoId && (r.cargoId !== cargoId || r.tipo !== tipo)) continue;
    const tel = telefonoWhatsApp(r.cargo.telefono);
    if (!tel) { sinTelefono++; continue; }
    const { error: e } = await supabase.rpc("queue_message", {
      p_destinatario: tel, p_plantilla: `recordatorio_${r.tipo}`, p_cuerpo: textoRecordatorio(r, datosPago),
      p_variables: { cargo_id: r.cargoId, tipo: r.tipo, saldo: r.saldo / 100, dias_atraso: r.diasAtraso },
      p_cargo_id: r.cargoId, p_dedupe_key: claveRecordatorio(r.cargoId, r.tipo, hoy), p_destinatario_nombre: r.cargo.inquilino,
    });
    if (e) console.error("[recordatorios] queue_message falló", e.code, e.message); else creados++;
  }
  volver("borradores", `&n=${creados}${sinTelefono ? `&sintel=${sinTelefono}` : ""}`);
}

/**
 * Acciones de la bandeja. `accion` = «aprobar-lote» (usa los marcados) · «enviar-aprobados» ·
 * «aprobar:<id>» · «descartar:<id>» · «manual:<id>» · «reintentar:<id>».
 * Aprobar SIEMPRE lo hace una persona (sesión de admin); el envío lo hace el servidor con el proveedor activo.
 */
export async function procesarBandeja(fd: FormData): Promise<void> {
  await requireAdmin();
  const accion = String(fd.get("accion") ?? "");
  const [verbo, idUno] = accion.split(":");
  const marcados = fd.getAll("ids").map(String).filter((x) => guid.safeParse(x).success);
  const supabase = await createClient();
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await supabase.rpc(fn, args);
    if (error) console.error(`[bandeja] ${fn} falló`, error.code, error.message);
    return !error;
  };
  if (idUno && !guid.safeParse(idUno).success) return volver("error");

  if (verbo === "descartar" && idUno) { await rpc("discard_message", { p_id: idUno, p_motivo: String(fd.get(`motivo:${idUno}`) ?? "") || null }); return volver("descartado"); }
  if (verbo === "manual" && idUno) {
    if (await rpc("mark_message_sent_manually", { p_id: idUno })) await registrarRecordatorios(supabase, [idUno]);
    return volver("manual");
  }
  if (verbo === "reintentar" && idUno) { if (!(await rpc("retry_message", { p_id: idUno }))) return volver("error"); }

  let ids: string[] = [];
  if (verbo === "aprobar-lote") ids = marcados;
  else if (verbo === "aprobar" || verbo === "reintentar") ids = idUno ? [idUno] : [];
  else if (verbo === "enviar-aprobados") {
    const { data } = await supabase.from("outbound_messages").select("id").eq("estado", "aprobado").limit(200);
    ids = (data ?? []).map((m) => m.id as string);
  } else return volver("error");
  if (ids.length === 0) return volver("nada");

  if (verbo === "aprobar-lote" || verbo === "aprobar") {
    if (!(await rpc("approve_messages", { p_ids: ids }))) return volver("error");
  }

  let admin;
  try { admin = createAdminClient(); } catch { return volver("sin-servicio"); }
  let proveedor;
  try { proveedor = obtenerProveedorMensajeria(); } catch (e) { console.error("[bandeja]", e); return volver("proveedor"); }
  const r = await enviarAprobados(admin, proveedor, ids);
  if (proveedor.entregaReal) await registrarRecordatorios(supabase, r.enviadosIds);
  volver(proveedor.entregaReal ? "enviados" : "simulados", `&n=${r.enviados}&f=${r.fallidos}`);
}

/** Un recordatorio realmente enviado (o marcado a mano) cuenta en el contador del cargo y en recordatorios_log. */
async function registrarRecordatorios(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  if (ids.length === 0) return;
  const { data } = await supabase.from("outbound_messages").select("plantilla, cargo_id").in("id", ids);
  for (const m of data ?? []) {
    const t = TIPOS.safeParse(String(m.plantilla).replace(/^recordatorio_/, ""));
    if (m.cargo_id && String(m.plantilla).startsWith("recordatorio_") && t.success) {
      await supabase.rpc("register_reminder_sent", { p_cargo_id: m.cargo_id, p_tipo: t.data });
    }
  }
}
