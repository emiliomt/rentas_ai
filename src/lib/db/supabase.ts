import type { SupabaseClient } from "@supabase/supabase-js";
import type { Repositorio } from "./tipos";
import { propietarioDeFila, type FilaConfiguracion, type FilaPropietario } from "./transformar";

const COLS = "id, nombre, email, telefono, rfc, clabe, tipo_comision, comision_valor, comision_tope, comision_colocacion";

/** Implementación actual: el aislamiento por propietario lo sigue haciendo RLS (se pasa el cliente con la sesión del usuario). */
export function repositorioSupabase(supabase: SupabaseClient): Repositorio {
  return {
    propietarios: {
      async listar() {
        const { data, error } = await supabase.from("propietarios").select(COLS).order("nombre");
        if (error) throw new Error(error.message);
        return ((data ?? []) as FilaPropietario[]).map(propietarioDeFila).sort((a, b) => a.nombre.localeCompare(b.nombre, "es-MX"));
      },
      async obtener(_actor, id) {
        const { data, error } = await supabase.from("propietarios").select(COLS).eq("id", id).maybeSingle();
        if (error) throw new Error(error.message);
        return data ? propietarioDeFila(data as FilaPropietario) : null;
      },
    },
    configuracion: {
      async obtener() {
        const { data, error } = await supabase.from("configuracion").select("comision_default_pct, dias_gracia, dias_aviso_previo").eq("id", 1).maybeSingle();
        if (error) throw new Error(error.message);
        if (!data) return null;
        const f = data as FilaConfiguracion;
        return { comisionDefaultPct: Number(f.comision_default_pct), diasGracia: f.dias_gracia, diasAvisoPrevio: f.dias_aviso_previo };
      },
    },
  };
}
