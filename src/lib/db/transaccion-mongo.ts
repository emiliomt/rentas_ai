import type { ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionesPagos, PuertosPagos } from "./pagos-mongo";

/** Subconjunto del driver de MongoDB que usa el adaptador (permite probarlo con un doble). */
export interface SesionLike { withTransaction<T>(fn: () => Promise<T>, opciones?: Record<string, unknown>): Promise<T>; endSession(): Promise<void> }
export interface ClienteLike { startSession(): SesionLike }
export interface DbLike { collection(nombre: string): CollectionDriver }
type Opc = { session?: SesionLike };
export interface CollectionDriver {
  find(f: Record<string, unknown>, o?: Opc): { toArray(): Promise<unknown[]> };
  findOne(f: Record<string, unknown>, o?: Opc): Promise<unknown | null>;
  insertOne(d: unknown, o?: Opc): Promise<unknown>;
  replaceOne(f: Record<string, unknown>, d: unknown, o?: Opc): Promise<unknown>;
  deleteOne(f: Record<string, unknown>, o?: Opc): Promise<unknown>;
}

/** Envuelve una colección del driver para que TODAS sus operaciones viajen en la sesión (o sin sesión para lecturas). */
export function conSesion<T>(col: CollectionDriver, sesion?: SesionLike): ColeccionEscritura<T> {
  const o: Opc | undefined = sesion ? { session: sesion } : undefined;
  return {
    find: (f) => col.find(f, o) as { toArray(): Promise<T[]> },
    findOne: (f) => col.findOne(f, o) as Promise<T | null>,
    insertOne: (d) => col.insertOne(d, o),
    replaceOne: (f, d) => col.replaceOne(f, d, o),
    deleteOne: (f) => col.deleteOne(f, o),
  };
}

const NOMBRES = { pagos: "pagos", pendientes: "pagosPendientes", eventos: "eventosPago", cargos: "cargos", contratos: "contratos", accionesLog: "accionesLog" } as const;
export const colecciones = (db: DbLike, sesion?: SesionLike): ColeccionesPagos => ({
  pagos: conSesion(db.collection(NOMBRES.pagos), sesion), pendientes: conSesion(db.collection(NOMBRES.pendientes), sesion),
  eventos: conSesion(db.collection(NOMBRES.eventos), sesion), cargos: conSesion(db.collection(NOMBRES.cargos), sesion),
  contratos: conSesion(db.collection(NOMBRES.contratos), sesion), accionesLog: conSesion(db.collection(NOMBRES.accionesLog), sesion),
});

/**
 * Transacción de Atlas (requiere replica set). `withTransaction` reintenta solo los errores transitorios
 * (conflictos de escritura entre pagos concurrentes sobre el mismo cargo), por lo que `fn` debe ser idempotente
 * respecto a su propio estado: aquí lo es porque lee y escribe únicamente dentro de la sesión.
 */
export function enTransaccionMongo(client: ClienteLike, db: DbLike): PuertosPagos["enTransaccion"] {
  return async (fn) => {
    const sesion = client.startSession();
    try {
      return await sesion.withTransaction(() => fn(colecciones(db, sesion)), {
        readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary",
      });
    } finally {
      await sesion.endSession();
    }
  };
}
