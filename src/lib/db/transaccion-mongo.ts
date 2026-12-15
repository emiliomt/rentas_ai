import type { ColeccionEscritura } from "./cluster-mongo";
import type { ColeccionesPagos, PuertosPagos } from "./pagos-mongo";
import type { ColeccionesLiq } from "./liquidacion-mongo";
import type { ColeccionesInc } from "./incidencias-mongo";
import type { ColeccionesMsg } from "./mensajes-mongo";
import type { ColeccionesColocacion } from "./colocacion-mongo";
import type { ColeccionesRec } from "./recordatorios-mongo";

/** Subconjunto del driver de MongoDB que usa el adaptador (permite probarlo con un doble). */
export interface SesionLike { withTransaction<T>(fn: () => Promise<T>, opciones?: Record<string, unknown>): Promise<T>; endSession(): Promise<void> }
export interface ClienteLike { startSession(): SesionLike }
export interface DbLike { collection(nombre: string): CollectionDriver }
type Opc = { session?: SesionLike };
export interface CollectionDriver {
  find(f: Record<string, unknown>, o?: Opc & { sort?: Record<string, 1 | -1>; limit?: number }): { toArray(): Promise<unknown[]> };
  findOne(f: Record<string, unknown>, o?: Opc): Promise<unknown | null>;
  insertOne(d: unknown, o?: Opc): Promise<unknown>;
  replaceOne(f: Record<string, unknown>, d: unknown, o?: Opc): Promise<unknown>;
  deleteOne(f: Record<string, unknown>, o?: Opc): Promise<unknown>;
}

/** Envuelve una colección del driver para que TODAS sus operaciones viajen en la sesión (o sin sesión para lecturas). */
export function conSesion<T>(col: CollectionDriver, sesion?: SesionLike): ColeccionEscritura<T> {
  const o: Opc | undefined = sesion ? { session: sesion } : undefined;
  return {
    find: (f, op) => col.find(f, op ? { ...o, ...op } : o) as { toArray(): Promise<T[]> },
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

/** Transacción de Atlas genérica: `construir(sesion)` arma las colecciones de la operación, todas con la misma sesión. */
export function transaccionGenerica<C>(client: ClienteLike, construir: (sesion: SesionLike) => C) {
  return async <T,>(fn: (c: C) => Promise<T>): Promise<T> => {
    const sesion = client.startSession();
    try {
      return await sesion.withTransaction(() => fn(construir(sesion)), { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary" });
    } finally {
      await sesion.endSession();
    }
  };
}

/** Colecciones de gastos y liquidaciones (nombres de colección en Mongo). */
export const coleccionesLiq = (db: DbLike, sesion?: SesionLike): ColeccionesLiq => ({
  gastos: conSesion(db.collection("gastos"), sesion), aprobaciones: conSesion(db.collection("aprobacionesGasto"), sesion),
  liquidaciones: conSesion(db.collection("liquidaciones"), sesion), pagos: conSesion(db.collection("pagos"), sesion),
  propietarios: conSesion(db.collection("propietarios"), sesion), unidades: conSesion(db.collection("unidades"), sesion),
  propiedades: conSesion(db.collection("propiedades"), sesion), accionesLog: conSesion(db.collection("accionesLog"), sesion),
});
export const coleccionesInc = (db: DbLike, sesion?: SesionLike): ColeccionesInc => ({
  incidencias: conSesion(db.collection("incidencias"), sesion), unidades: conSesion(db.collection("unidades"), sesion), accionesLog: conSesion(db.collection("accionesLog"), sesion),
});
export const enTransaccionIncMongo = (client: ClienteLike, db: DbLike) => transaccionGenerica(client, (s) => coleccionesInc(db, s));

export const coleccionesMsg = (db: DbLike, sesion?: SesionLike): ColeccionesMsg => ({
  mensajes: conSesion(db.collection("mensajes"), sesion), cargos: conSesion(db.collection("cargos"), sesion), contratos: conSesion(db.collection("contratos"), sesion),
  accionesLog: conSesion(db.collection("accionesLog"), sesion),
});
export const enTransaccionMsgMongo = (client: ClienteLike, db: DbLike) => transaccionGenerica(client, (s) => coleccionesMsg(db, s));

export const coleccionesColocacion = (db: DbLike, sesion?: SesionLike): ColeccionesColocacion => ({
  aplicantes: conSesion(db.collection("aplicantes"), sesion), unidades: conSesion(db.collection("unidades"), sesion), inquilinos: conSesion(db.collection("inquilinos"), sesion),
  contratos: conSesion(db.collection("contratos"), sesion), configuracion: conSesion(db.collection("configuracion"), sesion), accionesLog: conSesion(db.collection("accionesLog"), sesion),
});
export const enTransaccionColocacionMongo = (client: ClienteLike, db: DbLike) => transaccionGenerica(client, (s) => coleccionesColocacion(db, s));

export const coleccionesRec = (db: DbLike, sesion?: SesionLike): ColeccionesRec => ({
  recordatorios: conSesion(db.collection("recordatoriosLog"), sesion), cargos: conSesion(db.collection("cargos"), sesion), accionesLog: conSesion(db.collection("accionesLog"), sesion),
});
export const enTransaccionRecMongo = (client: ClienteLike, db: DbLike) => transaccionGenerica(client, (s) => coleccionesRec(db, s));

export const enTransaccionLiqMongo = (client: ClienteLike, db: DbLike) => transaccionGenerica(client, (s) => coleccionesLiq(db, s));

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
