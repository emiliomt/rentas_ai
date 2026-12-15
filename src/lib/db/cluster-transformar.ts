import type { Contrato, EstadoContrato, EstadoUnidad, Inquilino, Propiedad, Unidad } from "./cluster-tipos";
import { aCentavos, deCentavos } from "./transformar.ts";

export type FilaPropiedad = { id: string; nombre: string; direccion: string; ciudad: string; propietario_id: string; created_at?: string; updated_at?: string };
export type FilaUnidad = { id: string; propiedad_id: string; identificador: string; estado: EstadoUnidad; created_at?: string; updated_at?: string };
export type FilaInquilino = { id: string; nombre: string; telefono: string | null; email: string | null; aval_texto: string | null; aval_archivo: string | null; created_at?: string; updated_at?: string;
  ingreso_mensual_declarado?: number | string | null; ingreso_verificado?: boolean; empleador?: string | null; antiguedad_meses?: number | null; buro_resultado?: string | null; referencias?: unknown[] };
export type FilaContrato = {
  id: string; unidad_id: string; inquilino_id: string; renta_mensual: number | string; deposito: number | string; dia_pago: number;
  fecha_inicio: string; fecha_fin: string; archivo_pdf: string | null; estado: EstadoContrato;
  tiene_garantia: boolean; garantia_pct: number | string | null; garantia_tope_meses: number | null;
  proveedor_garantia: string | null; poliza_numero: string | null; poliza_vigencia: string | null;
  clabe_referencia: string | null; clabe_proveedor: string | null; created_at?: string; updated_at?: string;
};

export type DocPropiedad = { _id: string; nombre: string; direccion: string; ciudad: string; propietarioId: string };
export type DocUnidad = { _id: string; propiedadId: string; propietarioId: string; identificador: string; estado: EstadoUnidad };
/** Datos de evaluación (Fase 5): solo ingreso, empleo, buró y referencias; nunca datos personales protegidos. Solo los ve un administrador. */
export type PerfilInquilino = {
  ingresoMensualCentavos: number | null; ingresoVerificado: boolean; empleador: string | null; antiguedadMeses: number | null;
  buroResultado: string | null; referencias: unknown[];
};
export type DocInquilino = { _id: string; nombre: string; telefono: string | null; email: string | null; avalTexto: string | null; avalArchivo: string | null; perfil?: PerfilInquilino };
export type DocContrato = {
  _id: string; propietarioId: string; unidadId: string; inquilinoId: string;
  rentaCentavos: number; depositoCentavos: number; diaPago: number; fechaInicio: string; fechaFin: string;
  archivoPdf: string | null; estado: EstadoContrato;
  garantia: { tiene: boolean; pct: number | null; topeMeses: number | null; proveedor: string | null; polizaNumero: string | null; polizaVigencia: string | null };
  clabe: { referencia: string | null; proveedor: string | null };
};

export const docDePropiedadFila = (f: FilaPropiedad): DocPropiedad => ({ _id: f.id, nombre: f.nombre, direccion: f.direccion, ciudad: f.ciudad, propietarioId: f.propietario_id });
export const docDeUnidadFila = (f: FilaUnidad, propietarioId: string): DocUnidad => ({ _id: f.id, propiedadId: f.propiedad_id, propietarioId, identificador: f.identificador, estado: f.estado });
export const docDeInquilinoFila = (f: FilaInquilino): DocInquilino => ({
  _id: f.id, nombre: f.nombre, telefono: f.telefono, email: f.email, avalTexto: f.aval_texto, avalArchivo: f.aval_archivo,
  ...(f.ingreso_verificado === undefined ? {} : {
    perfil: {
      ingresoMensualCentavos: f.ingreso_mensual_declarado == null ? null : aCentavos(f.ingreso_mensual_declarado), ingresoVerificado: f.ingreso_verificado,
      empleador: f.empleador ?? null, antiguedadMeses: f.antiguedad_meses ?? null, buroResultado: f.buro_resultado ?? null, referencias: f.referencias ?? [],
    },
  }),
});
export const docDeContratoFila = (f: FilaContrato, propietarioId: string): DocContrato => ({
  _id: f.id, propietarioId, unidadId: f.unidad_id, inquilinoId: f.inquilino_id,
  rentaCentavos: aCentavos(f.renta_mensual), depositoCentavos: aCentavos(f.deposito), diaPago: f.dia_pago,
  fechaInicio: f.fecha_inicio, fechaFin: f.fecha_fin, archivoPdf: f.archivo_pdf, estado: f.estado,
  garantia: {
    tiene: f.tiene_garantia, pct: f.garantia_pct == null ? null : Number(f.garantia_pct), topeMeses: f.garantia_tope_meses,
    proveedor: f.proveedor_garantia, polizaNumero: f.poliza_numero, polizaVigencia: f.poliza_vigencia,
  },
  clabe: { referencia: f.clabe_referencia, proveedor: f.clabe_proveedor },
});

export const propiedadDeDoc = (d: DocPropiedad): Propiedad => ({ id: d._id, nombre: d.nombre, direccion: d.direccion, ciudad: d.ciudad, propietarioId: d.propietarioId });
export const unidadDeDoc = (d: DocUnidad): Unidad => ({ id: d._id, propiedadId: d.propiedadId, propietarioId: d.propietarioId, identificador: d.identificador, estado: d.estado });
export const inquilinoDeDoc = (d: DocInquilino): Inquilino => ({ id: d._id, nombre: d.nombre, telefono: d.telefono, email: d.email, avalTexto: d.avalTexto, avalArchivo: d.avalArchivo });
export const contratoDeDoc = (d: DocContrato): Contrato => ({
  id: d._id, unidadId: d.unidadId, inquilinoId: d.inquilinoId, propietarioId: d.propietarioId,
  rentaMensual: deCentavos(d.rentaCentavos), deposito: deCentavos(d.depositoCentavos), diaPago: d.diaPago,
  fechaInicio: d.fechaInicio, fechaFin: d.fechaFin, archivoPdf: d.archivoPdf, estado: d.estado,
  tieneGarantia: d.garantia.tiene, garantiaPct: d.garantia.pct, garantiaTopeMeses: d.garantia.topeMeses,
  proveedorGarantia: d.garantia.proveedor, polizaNumero: d.garantia.polizaNumero, polizaVigencia: d.garantia.polizaVigencia,
  clabeReferencia: d.clabe.referencia, clabeProveedor: d.clabe.proveedor,
});
/** propietarioId no existe en la fila SQL: se resuelve por unidad → propiedad al leer. */
export const contratoDeFila = (f: FilaContrato, propietarioId: string): Contrato => contratoDeDoc(docDeContratoFila(f, propietarioId));

export type FilaCargo = {
  id: string; contrato_id: string; periodo: string; monto: number | string; vence: string; estado: "pendiente" | "pagado" | "parcial" | "vencido";
  recordatorios_enviados: number; created_at?: string;
};
export type DocCargoExport = {
  _id: string; contratoId: string; unidadId: string; propietarioId: string; periodo: string; montoCentavos: number; vence: string;
  estado: FilaCargo["estado"]; recordatoriosEnviados: number;
};
export const docDeCargoFila = (f: FilaCargo, unidadId: string, propietarioId: string): DocCargoExport => ({
  _id: f.id, contratoId: f.contrato_id, unidadId, propietarioId, periodo: f.periodo, montoCentavos: aCentavos(f.monto), vence: f.vence,
  estado: f.estado, recordatoriosEnviados: f.recordatorios_enviados,
});
