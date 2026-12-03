"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { actualizarVencidos } from "@/lib/cargos";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { configuracionSchema } from "@/lib/validation/configuracion";

export async function guardarConfiguracion(_previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  const parsed = configuracionSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data, error } = await supabase.from("configuracion").update(parsed.data).eq("id", 1).select("id");
  if (error) return estadoDb(error, fd);
  if (!data?.length) return { ok: false, mensaje: "No existe la fila de configuración (¿se aplicaron las migraciones?).", valores: planoDeForm(fd) };

  // Los días de gracia cambian qué cargos están vencidos: se recalcula al momento en lugar de esperar al cron de mañana.
  let nota = "";
  try {
    const r = await actualizarVencidos(createAdminClient());
    nota = r.ok ? (r.actualizados ? ` Se actualizó el estado de ${r.actualizados} cargo(s).` : "") : " (No se pudieron recalcular los estados ahora; el cron diario lo hará.)";
  } catch { nota = " (Sin SUPABASE_SERVICE_ROLE_KEY no se recalculan los estados al instante; el cron diario lo hará.)"; }

  revalidatePath("/admin/configuracion");
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin/recordatorios");
  revalidatePath("/admin");
  return { ok: true, mensaje: `Configuración guardada.${nota}`, valores: planoDeForm(fd) };
}
