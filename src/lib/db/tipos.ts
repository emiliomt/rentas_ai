/** Contrato de datos del piloto Fase 0. Sin imports de runtime: lo usa también el script de exportación. */
export type Actor = { rol: "admin" } | { rol: "propietario"; propietarioId: string };

export type TipoComision = "porcentaje" | "porcentaje_con_tope" | "fija";

export type Propietario = {
  id: string;
  nombre: string;
  email: string;
  telefono: string | null;
  rfc: string | null;
  clabe: string | null;
  tipoComision: TipoComision;
  /** % (porcentaje / con tope) o MXN por liquidación (fija). */
  comisionValor: number;
  /** MXN por liquidación; solo con tope. */
  comisionTope: number | null;
  comisionColocacion: number;
};

export type Configuracion = {
  comisionDefaultPct: number;
  diasGracia: number;
  diasAvisoPrevio: number;
};

export interface RepoPropietarios {
  /** Admin: todos. Propietario: solo el suyo. */
  listar(actor: Actor): Promise<Propietario[]>;
  /** null si no existe o el actor no puede verlo (nunca distingue, para no filtrar existencia). */
  obtener(actor: Actor, id: string): Promise<Propietario | null>;
}

export interface RepoConfiguracion {
  obtener(): Promise<Configuracion | null>;
}

export interface Repositorio {
  propietarios: RepoPropietarios;
  configuracion: RepoConfiguracion;
}
