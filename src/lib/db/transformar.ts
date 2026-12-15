import type { Configuracion, Propietario, TipoComision } from "./tipos";

/** Fila de Postgres (snake_case, numeric como número/cadena) → documento Mongo (centavos enteros, ids conservados). */
export type FilaPropietario = {
  id: string; nombre: string; email: string; telefono: string | null; rfc: string | null; clabe: string | null;
  tipo_comision: TipoComision; comision_valor: number | string; comision_tope: number | string | null; comision_colocacion: number | string;
  created_at?: string; updated_at?: string;
};
export type FilaConfiguracion = {
  comision_default_pct: number | string; dias_gracia: number; dias_aviso_previo: number;
};

export type DocPropietario = {
  _id: string; nombre: string; email: string; telefono: string | null; rfc: string | null; clabe: string | null;
  modeloComision: { tipo: TipoComision; porcentaje?: number; cuotaCentavos?: number; topeCentavos?: number };
  comisionColocacionCentavos: number;
  creadoEn?: string; actualizadoEn?: string;
};
export type DocConfiguracion = { _id: "global"; comisionDefaultPct: number; diasGracia: number; diasAvisoPrevio: number; umbralAprobacionGastoCentavos?: number;
  /** Reglas de evaluación de aplicantes (0 / false = no se exige). Ausente = valores por defecto. */
  colocacion?: { ingresoMultiplo: number; buroSinGraves: boolean; minReferencias: number; antiguedadMinMeses: number };
};

export const aCentavos = (mxn: number | string): number => Math.round(Number(mxn) * 100);
export const deCentavos = (c: number): number => c / 100;

export function docDePropietarioFila(f: FilaPropietario): DocPropietario {
  const valor = Number(f.comision_valor);
  const modeloComision: DocPropietario["modeloComision"] = { tipo: f.tipo_comision };
  if (f.tipo_comision === "fija") modeloComision.cuotaCentavos = aCentavos(valor);
  else modeloComision.porcentaje = valor;
  if (f.tipo_comision === "porcentaje_con_tope" && f.comision_tope != null) modeloComision.topeCentavos = aCentavos(f.comision_tope);
  return {
    _id: f.id, nombre: f.nombre, email: f.email, telefono: f.telefono, rfc: f.rfc, clabe: f.clabe,
    modeloComision,
    comisionColocacionCentavos: aCentavos(f.comision_colocacion),
    ...(f.created_at ? { creadoEn: f.created_at } : {}),
    ...(f.updated_at ? { actualizadoEn: f.updated_at } : {}),
  };
}

export function propietarioDeDoc(d: DocPropietario): Propietario {
  const m = d.modeloComision;
  return {
    id: d._id, nombre: d.nombre, email: d.email, telefono: d.telefono, rfc: d.rfc, clabe: d.clabe,
    tipoComision: m.tipo,
    comisionValor: m.tipo === "fija" ? deCentavos(m.cuotaCentavos ?? 0) : (m.porcentaje ?? 0),
    comisionTope: m.tipo === "porcentaje_con_tope" && m.topeCentavos != null ? deCentavos(m.topeCentavos) : null,
    comisionColocacion: deCentavos(d.comisionColocacionCentavos),
  };
}

export function propietarioDeFila(f: FilaPropietario): Propietario {
  return propietarioDeDoc(docDePropietarioFila(f));
}

export const docDeConfiguracionFila = (f: FilaConfiguracion): DocConfiguracion => ({
  _id: "global", comisionDefaultPct: Number(f.comision_default_pct), diasGracia: f.dias_gracia, diasAvisoPrevio: f.dias_aviso_previo,
});
export const configuracionDeDoc = (d: DocConfiguracion): Configuracion => ({
  comisionDefaultPct: d.comisionDefaultPct, diasGracia: d.diasGracia, diasAvisoPrevio: d.diasAvisoPrevio,
});

/** Huella estable para verificar que origen y destino coinciden (orden de claves y de documentos irrelevante). */
export function huella(valor: unknown): string {
  const ordenar = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(ordenar)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, ordenar(x)]))
      : v;
  return JSON.stringify(ordenar(valor));
}
