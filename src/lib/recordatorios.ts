import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mensajeRecordatorio, recordatoriosDelDia, type CargoParaRecordatorio, type Recordatorio } from "@/domain/recordatorios";
import { un } from "@/lib/consultas";
import { hoyMx } from "@/lib/dates";

type Rel<T> = T | T[] | null;
type Fila = {
  id: string; monto: number; vence: string; periodo: string; pagos: { monto: number }[];
  contratos: { clabe_referencia: string | null; unidades: { identificador: string; propiedades: Rel<{ nombre: string }> } | null; inquilinos: Rel<{ nombre: string; telefono: string | null }> } | null;
};

/** Clave de idempotencia del borrador de un recordatorio: uno por cargo, tipo y día. */
export const claveRecordatorio = (cargoId: string, tipo: string, fecha: string) => `recordatorio:${cargoId}:${tipo}:${fecha}`;

/** Recordatorios que tocan hoy + lo necesario para armar sus textos (la misma consulta para la pantalla y las acciones). */
export async function cargarRecordatorios(supabase: SupabaseClient) {
  const hoy = hoyMx();
  const [cargosRes, cfgRes, logRes] = await Promise.all([
    supabase.from("cargos").select("id, monto, vence, periodo, pagos(monto), contratos(clabe_referencia, unidades(identificador, propiedades(nombre)), inquilinos(nombre, telefono))").neq("estado", "pagado"),
    supabase.from("configuracion").select("dias_aviso_previo, datos_pago").eq("id", 1).maybeSingle(),
    supabase.from("recordatorios_log").select("cargo_id, tipo, marcado_enviado_en").eq("fecha", hoy),
  ]);
  const diasAviso = Number(cfgRes.data?.dias_aviso_previo ?? 3);
  const datosPago = (cfgRes.data?.datos_pago as string | null) ?? null;
  const cargos: CargoParaRecordatorio[] = ((cargosRes.data ?? []) as unknown as Fila[]).map((c) => ({
    id: c.id, monto: c.monto, vence: c.vence, periodo: c.periodo, pagos: c.pagos ?? [],
    propiedad: un(c.contratos?.unidades?.propiedades)?.nombre ?? "—", unidad: c.contratos?.unidades?.identificador ?? "—",
    inquilino: un(c.contratos?.inquilinos)?.nombre ?? "Inquilino", telefono: un(c.contratos?.inquilinos)?.telefono ?? null,
    clabe: c.contratos?.clabe_referencia ?? null,
  }));
  const lista = recordatoriosDelDia(cargos, hoy, { diasAviso });
  const enviados = new Map((logRes.data ?? []).map((l) => [`${l.cargo_id}:${l.tipo}`, l.marcado_enviado_en as string | null]));
  return { hoy, lista, cargos, enviados, diasAviso, datosPago, error: !!(cargosRes.error || cfgRes.error || logRes.error) };
}

export const textoRecordatorio = (r: Recordatorio, datosPago: string | null) => mensajeRecordatorio(r, { datosPago });
