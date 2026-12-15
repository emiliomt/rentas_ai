import type { Ejecutor } from "./cargos-tipos";
import type { Actor } from "./tipos";

/** Error de reglas de negocio con código estable (igual en Supabase y Mongo) y mensaje curado en es-MX. */
export class ErrorNegocio extends Error {
  constructor(public codigo: "activo_duplicado" | "dependientes" | "no_encontrado" | "clabe_protegida" | "datos_invalidos" | "sin_permiso" | "periodo_invalido" | "monto_menor_pagado" | "excede_saldo" | "congelado" | "ya_resuelto" | "solo_humano" | "liquidacion_previa_abierta" | "desactualizada" | "monto_no_coincide" | "sin_movimientos" | "enlace_invalido", mensaje: string) {
    super(mensaje);
    this.name = "ErrorNegocio";
  }
}

export type EstadoContrato = "borrador" | "activo" | "terminado" | "cancelado";
export type EstadoUnidad = "vacia" | "rentada" | "mantenimiento" | "en_colocacion";

export type Propiedad = { id: string; nombre: string; direccion: string; ciudad: string; propietarioId: string };
export type Unidad = { id: string; propiedadId: string; propietarioId: string; identificador: string; estado: EstadoUnidad };
export type Inquilino = { id: string; nombre: string; telefono: string | null; email: string | null; avalTexto: string | null; avalArchivo: string | null };

export type Contrato = {
  id: string; unidadId: string; inquilinoId: string; propietarioId: string;
  rentaMensual: number; deposito: number; diaPago: number;
  fechaInicio: string; fechaFin: string; archivoPdf: string | null; estado: EstadoContrato;
  tieneGarantia: boolean; garantiaPct: number | null; garantiaTopeMeses: number | null;
  proveedorGarantia: string | null; polizaNumero: string | null; polizaVigencia: string | null;
  clabeReferencia: string | null; clabeProveedor: string | null;
};
export type ContratoDetalle = Contrato & { unidadIdentificador: string | null; propiedadNombre: string | null; inquilinoNombre: string | null };

/** Campos editables. La CLABE NO está aquí: solo cambia con `asignarClabe` (regla del trigger trg_contratos_clabe). */
export type EntradaContrato = Omit<Contrato, "id" | "propietarioId" | "clabeReferencia" | "clabeProveedor" | "archivoPdf"> & { archivoPdf?: string | null };

export interface RepoContratos {
  listar(actor: Actor, filtro?: { estado?: EstadoContrato }): Promise<ContratoDetalle[]>;
  obtener(actor: Actor, id: string): Promise<Contrato | null>;
  crear(actor: Actor, datos: EntradaContrato): Promise<Contrato>;
  actualizar(actor: Actor, id: string, datos: Partial<EntradaContrato>): Promise<Contrato>;
  eliminar(actor: Actor, id: string): Promise<void>;
  /** Idempotente si ya tiene esa CLABE. `opciones.ejecutor` identifica a quien actúa para la bitácora (`clabe_assigned`). */
  asignarClabe(actor: Actor, id: string, referencia: string, proveedor: string, opciones?: { ejecutor?: Ejecutor; minutos?: number | null }): Promise<void>;
}
export interface RepoUnidades {
  listar(actor: Actor): Promise<Unidad[]>;
  obtener(actor: Actor, id: string): Promise<Unidad | null>;
}
export interface RepoInquilinos {
  /** Admin: todos. Propietario: solo quienes tienen contrato en sus unidades. */
  listar(actor: Actor): Promise<Inquilino[]>;
  obtener(actor: Actor, id: string): Promise<Inquilino | null>;
}
export interface RepoPropiedades {
  listar(actor: Actor): Promise<Propiedad[]>;
  obtener(actor: Actor, id: string): Promise<Propiedad | null>;
}
export interface RepositorioCluster {
  contratos: RepoContratos; unidades: RepoUnidades; inquilinos: RepoInquilinos; propiedades: RepoPropiedades;
}
