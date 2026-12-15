import type { SupabaseClient } from "@supabase/supabase-js";
import { ErrorNegocio, type Contrato, type ContratoDetalle, type EntradaContrato, type RepositorioCluster } from "./cluster-tipos";
import {
  contratoDeFila, type FilaContrato, type FilaInquilino, type FilaPropiedad, type FilaUnidad,
} from "./cluster-transformar";

const COLS_CONTRATO = "id, unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, archivo_pdf, estado, tiene_garantia, garantia_pct, garantia_tope_meses, proveedor_garantia, poliza_numero, poliza_vigencia, clabe_referencia, clabe_proveedor";
type Embebido = { unidades: { identificador: string; propiedades: { nombre: string; propietario_id: string } | { nombre: string; propietario_id: string }[] | null } | null; inquilinos: { nombre: string } | { nombre: string }[] | null };
const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);

/** Traduce errores de Postgres (constraints y triggers de las migraciones) a ErrorNegocio con los mismos códigos que Mongo. */
export function errorDeDb(e: { code?: string; message: string }): Error {
  if (e.code === "23505" && /contratos_unidad_activo_uniq/.test(e.message)) return new ErrorNegocio("activo_duplicado", "Esta unidad ya tiene un contrato activo.");
  if (e.code === "23503" && /delete|eliminar|violates foreign key/.test(e.message)) return new ErrorNegocio("dependientes", "Este contrato ya tiene cargos o pagos y no se puede eliminar. Cámbialo a «Terminado» o «Cancelado».");
  if (e.code === "42501") return new ErrorNegocio("sin_permiso", "Solo un administrador puede modificar contratos.");
  if (e.code === "P0001") return new ErrorNegocio(/CLABE/.test(e.message) ? "clabe_protegida" : "datos_invalidos", e.message);
  if (e.code === "23514" || e.code === "23502" || e.code === "23503") return new ErrorNegocio("datos_invalidos", "Los datos del contrato no son válidos.");
  return new Error(e.message);
}

const aFilaEscritura = (d: Partial<EntradaContrato>) => {
  const m: Record<string, unknown> = {};
  const poner = (k: string, v: unknown) => { if (v !== undefined) m[k] = v; };
  poner("unidad_id", d.unidadId); poner("inquilino_id", d.inquilinoId); poner("renta_mensual", d.rentaMensual); poner("deposito", d.deposito);
  poner("dia_pago", d.diaPago); poner("fecha_inicio", d.fechaInicio); poner("fecha_fin", d.fechaFin); poner("archivo_pdf", d.archivoPdf); poner("estado", d.estado);
  poner("tiene_garantia", d.tieneGarantia); poner("garantia_pct", d.garantiaPct); poner("garantia_tope_meses", d.garantiaTopeMeses);
  poner("proveedor_garantia", d.proveedorGarantia); poner("poliza_numero", d.polizaNumero); poner("poliza_vigencia", d.polizaVigencia);
  return m;
};

/** Implementación actual: RLS filtra por rol, los triggers/constraints de Postgres aplican las reglas. */
export function repositorioClusterSupabase(sb: SupabaseClient): RepositorioCluster {
  /** propietario_id sale de unidad → propiedad (en Postgres no está desnormalizado). */
  async function propietarioDeUnidad(unidadId: string): Promise<string> {
    const { data, error } = await sb.from("unidades").select("propiedades(propietario_id)").eq("id", unidadId).maybeSingle();
    if (error) throw errorDeDb(error);
    const p = uno((data as { propiedades: { propietario_id: string } | { propietario_id: string }[] | null } | null)?.propiedades);
    if (!p) throw new ErrorNegocio("datos_invalidos", "La unidad no existe.");
    return p.propietario_id;
  }
  async function leer(id: string): Promise<Contrato | null> {
    const { data, error } = await sb.from("contratos").select(COLS_CONTRATO).eq("id", id).maybeSingle();
    if (error) throw errorDeDb(error);
    return data ? contratoDeFila(data as FilaContrato, await propietarioDeUnidad((data as FilaContrato).unidad_id)) : null;
  }

  return {
    propiedades: {
      async listar() {
        const { data, error } = await sb.from("propiedades").select("id, nombre, direccion, ciudad, propietario_id").order("nombre");
        if (error) throw errorDeDb(error);
        return ((data ?? []) as FilaPropiedad[]).map((f) => ({ id: f.id, nombre: f.nombre, direccion: f.direccion, ciudad: f.ciudad, propietarioId: f.propietario_id }));
      },
      async obtener(_a, id) {
        const { data, error } = await sb.from("propiedades").select("id, nombre, direccion, ciudad, propietario_id").eq("id", id).maybeSingle();
        if (error) throw errorDeDb(error);
        const f = data as FilaPropiedad | null;
        return f ? { id: f.id, nombre: f.nombre, direccion: f.direccion, ciudad: f.ciudad, propietarioId: f.propietario_id } : null;
      },
    },
    unidades: {
      async listar() {
        const { data, error } = await sb.from("unidades").select("id, propiedad_id, identificador, estado, propiedades(propietario_id)");
        if (error) throw errorDeDb(error);
        return ((data ?? []) as unknown as (FilaUnidad & { propiedades: { propietario_id: string } | { propietario_id: string }[] | null })[])
          .map((f) => ({ id: f.id, propiedadId: f.propiedad_id, propietarioId: uno(f.propiedades)?.propietario_id ?? "", identificador: f.identificador, estado: f.estado }))
          .sort((x, y) => x.identificador.localeCompare(y.identificador, "es-MX", { numeric: true }));
      },
      async obtener(_a, id) {
        const { data, error } = await sb.from("unidades").select("id, propiedad_id, identificador, estado, propiedades(propietario_id)").eq("id", id).maybeSingle();
        if (error) throw errorDeDb(error);
        const f = data as unknown as (FilaUnidad & { propiedades: { propietario_id: string } | { propietario_id: string }[] | null }) | null;
        return f ? { id: f.id, propiedadId: f.propiedad_id, propietarioId: uno(f.propiedades)?.propietario_id ?? "", identificador: f.identificador, estado: f.estado } : null;
      },
    },
    inquilinos: {
      async listar() {
        const { data, error } = await sb.from("inquilinos").select("id, nombre, telefono, email, aval_texto, aval_archivo").order("nombre");
        if (error) throw errorDeDb(error);
        return ((data ?? []) as FilaInquilino[]).map((f) => ({ id: f.id, nombre: f.nombre, telefono: f.telefono, email: f.email, avalTexto: f.aval_texto, avalArchivo: f.aval_archivo }));
      },
      async obtener(_a, id) {
        const { data, error } = await sb.from("inquilinos").select("id, nombre, telefono, email, aval_texto, aval_archivo").eq("id", id).maybeSingle();
        if (error) throw errorDeDb(error);
        const f = data as FilaInquilino | null;
        return f ? { id: f.id, nombre: f.nombre, telefono: f.telefono, email: f.email, avalTexto: f.aval_texto, avalArchivo: f.aval_archivo } : null;
      },
    },
    contratos: {
      async listar(_a, filtro) {
        let q = sb.from("contratos").select(`${COLS_CONTRATO}, unidades(identificador, propiedades(nombre, propietario_id)), inquilinos(nombre)`).order("fecha_fin");
        if (filtro?.estado) q = q.eq("estado", filtro.estado);
        const { data, error } = await q;
        if (error) throw errorDeDb(error);
        return ((data ?? []) as unknown as (FilaContrato & Embebido)[]).map((f): ContratoDetalle => {
          const prop = uno(f.unidades?.propiedades);
          return { ...contratoDeFila(f, prop?.propietario_id ?? ""), unidadIdentificador: f.unidades?.identificador ?? null, propiedadNombre: prop?.nombre ?? null, inquilinoNombre: uno(f.inquilinos)?.nombre ?? null };
        });
      },
      obtener: (_a, id) => leer(id),
      async crear(_a, d) {
        const { data, error } = await sb.from("contratos").insert(aFilaEscritura(d)).select("id").single();
        if (error) throw errorDeDb(error);
        return (await leer((data as { id: string }).id))!;
      },
      async actualizar(_a, id, d) {
        const { error } = await sb.from("contratos").update(aFilaEscritura(d)).eq("id", id);
        if (error) throw errorDeDb(error);
        const r = await leer(id);
        if (!r) throw new ErrorNegocio("no_encontrado", "El contrato ya no existe.");
        return r;
      },
      async eliminar(_a, id) {
        const { error } = await sb.from("contratos").delete().eq("id", id);
        if (error) throw errorDeDb(error);
      },
      async asignarClabe(_a, id, referencia, proveedor, opciones) {
        // La CLABE solo cambia por la función de la base (el trigger bloquea escrituras directas).
        const { error } = await sb.rpc("assign_clabe", { p_contrato_id: id, p_clabe: referencia, p_proveedor: proveedor, p_actor_id: opciones?.ejecutor?.id ?? null, p_minutes: opciones?.minutos ?? null });
        if (error) throw errorDeDb(error);
      },
    },
  };
}
