"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { archivoDeForm, borrarArchivo, subirArchivo } from "@/lib/archivos";
import { un } from "@/lib/consultas";
import { estadoDb, estadoDesdeZod, planoDeForm, type EstadoForm } from "@/lib/crud";
import { hoyMx } from "@/lib/dates";
import { saldoCentavos } from "@/domain/cobranza";
import { generarCargos } from "@/lib/cargos";
import { periodoValido } from "@/lib/liquidaciones";
import { aCentavos } from "@/lib/money";
import { cargoSchema } from "@/lib/validation/operacion";
import { createClient } from "@/lib/supabase/server";
import { pagoSchema } from "@/lib/validation/operacion";

const idValido = (id: string) => z.guid().safeParse(id).success;

export async function registrarPago(cargoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };

  const supabase = await createClient();
  const { data: cargo } = await supabase.from("cargos").select("id, monto, contratos(unidad_id), pagos(monto)").eq("id", cargoId).maybeSingle();
  if (!cargo) return { ok: false, mensaje: "El cargo ya no existe." };
  const unidadId = un(cargo.contratos as { unidad_id: string } | { unidad_id: string }[] | null)?.unidad_id;
  if (!unidadId) return { ok: false, mensaje: "El cargo no tiene contrato." };

  const saldo = saldoCentavos({ monto: cargo.monto, pagos: cargo.pagos ?? [] });
  if (saldo <= 0) return { ok: false, mensaje: "Este cargo ya está pagado por completo.", valores: planoDeForm(fd) };

  const parsed = pagoSchema({ saldoCentavos: saldo, hoy: hoyMx() }).safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  let path: string | null = null;
  const archivo = archivoDeForm(fd, "comprobante");
  if (archivo) {
    const r = await subirArchivo(supabase, "comprobantes", `${unidadId}/pagos`, archivo, ["pdf", "jpeg", "png", "webp", "heic"]);
    if (!r.ok) return { ok: false, mensaje: r.mensaje, errores: { comprobante: r.mensaje }, valores: planoDeForm(fd) };
    path = r.path;
  }

  // registrado_por lo llena la base (auth.uid()); el estado del cargo lo recalcula el trigger.
  const { error } = await supabase.from("pagos").insert({ cargo_id: cargoId, ...parsed.data, comprobante_path: path });
  if (error) {
    await borrarArchivo(supabase, "comprobantes", path);
    return estadoDb(error, fd);
  }
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza/${cargoId}?ok=pago`);
}

export async function eliminarPago(cargoId: string, pagoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId) || !idValido(pagoId)) return { ok: false, mensaje: "Pago no válido." };
  const supabase = await createClient();
  const { data: pago } = await supabase.from("pagos").select("comprobante_path").eq("id", pagoId).eq("cargo_id", cargoId).maybeSingle();
  const { data, error } = await supabase.from("pagos").delete().eq("id", pagoId).eq("cargo_id", cargoId).select("id");
  if (error) return estadoDb(error, fd, "eliminar");
  if (!data?.length) return { ok: false, mensaje: "El pago ya no existe." };
  await borrarArchivo(supabase, "comprobantes", pago?.comprobante_path);
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza/${cargoId}?ok=pago-eliminado`);
}

/** Boton «Generar cargos» de Cobranza: misma funcion que el cron, con la sesion del admin. Idempotente. */
export async function generarCargosDelMes(periodo: string): Promise<void> {
  await requireAdmin();
  const mes = periodoValido(periodo);
  if (!mes) redirect("/admin/cobranza");
  const r = await generarCargos(await createClient(), mes);
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  const base = `/admin/cobranza?mes=${mes.slice(0, 7)}`;
  redirect(r.ok ? `${base}&ok=generados&n=${r.creados}&e=${r.yaExistian}&o=${r.omitidos}` : `${base}&err=generar`);
}

/** Ajuste puntual de un cargo (prorrateo o descuento acordado). El monto no puede quedar por debajo de lo ya pagado. */
export async function actualizarCargo(cargoId: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };
  const parsed = cargoSchema.safeParse(planoDeForm(fd));
  if (!parsed.success) return estadoDesdeZod(parsed.error, fd);

  const supabase = await createClient();
  const { data: cargo } = await supabase.from("cargos").select("id, pagos(monto)").eq("id", cargoId).maybeSingle();
  if (!cargo) return { ok: false, mensaje: "El cargo ya no existe.", valores: planoDeForm(fd) };
  const pagado = ((cargo.pagos ?? []) as { monto: number }[]).reduce((s, p) => s + aCentavos(p.monto), 0);
  if (aCentavos(parsed.data.monto) < pagado) {
    return {
      ok: false, mensaje: "Revisa los campos marcados.",
      errores: { monto: `Ya se pagó más que eso: el monto no puede ser menor a $${(pagado / 100).toFixed(2)}` },
      valores: planoDeForm(fd),
    };
  }
  const { error } = await supabase.from("cargos").update(parsed.data).eq("id", cargoId); // el trigger recalcula el estado
  if (error) return estadoDb(error, fd);
  revalidatePath("/admin/cobranza");
  revalidatePath(`/admin/cobranza/${cargoId}`);
  revalidatePath("/admin");
  return { ok: true, mensaje: "Cargo actualizado.", valores: planoDeForm(fd) };
}

export async function eliminarCargo(cargoId: string, periodo: string, _previo: EstadoForm, fd: FormData): Promise<EstadoForm> {
  await requireAdmin();
  if (!idValido(cargoId)) return { ok: false, mensaje: "Cargo no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("cargos").delete().eq("id", cargoId);
  if (error) {
    const e = estadoDb(error, fd, "eliminar");
    if (error.code === "23503") e.mensaje = "Este cargo ya tiene pagos y no se puede eliminar. Quita primero los pagos.";
    return e;
  }
  revalidatePath("/admin/cobranza");
  revalidatePath("/admin");
  redirect(`/admin/cobranza?mes=${periodo.slice(0, 7)}`);
}
