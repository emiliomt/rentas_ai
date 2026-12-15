// Doble de pruebas: colecciones de Mongo en memoria y transacción con reversión (snapshot/rollback). Solo para pruebas.
import type { ColeccionEscritura } from "./cluster-mongo";
import { ErrorNegocio } from "./cluster-tipos";

export type Doc = Record<string, unknown> & { _id: string };
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(d[k]);
    if (v && typeof v === "object" && ("$gte" in (v as object) || "$lt" in (v as object) || "$lte" in (v as object) || "$gt" in (v as object))) {
      const o = v as { $gte?: string; $gt?: string; $lt?: string; $lte?: string }, x = d[k] as string;
      return (o.$gte === undefined || x >= o.$gte) && (o.$gt === undefined || x > o.$gt) && (o.$lt === undefined || x < o.$lt) && (o.$lte === undefined || x <= o.$lte);
    }
    return d[k] === v;
  });

export function col<T extends Doc>(docs: T[], gancho?: () => void): ColeccionEscritura<T> {
  return {
    find: (f, op) => ({
      toArray: async () => {
        let r = docs.filter((d) => coincide(d, f)).map((d) => structuredClone(d));
        const orden = Object.entries(op?.sort ?? {});
        if (orden.length) r = r.sort((a, b) => { for (const [k, dir] of orden) { const c = String(a[k] ?? "").localeCompare(String(b[k] ?? "")); if (c) return c * dir; } return 0; });
        return op?.limit ? r.slice(0, op.limit) : r;
      },
    }),
    findOne: async (f) => { const d = docs.find((x) => coincide(x, f)); return d ? structuredClone(d) : null; },
    insertOne: async (d) => { gancho?.(); docs.push(structuredClone(d)); },
    replaceOne: async (f, d) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs[i] = structuredClone(d); },
    deleteOne: async (f) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs.splice(i, 1); },
  };
}

/** Transacción atómica de pruebas: si `fn` lanza, todos los arreglos vuelven a su estado previo. */
export function transaccional<C>(arreglos: Doc[][], cols: C) {
  return async <T,>(fn: (c: C) => Promise<T>): Promise<T> => {
    const snap = arreglos.map((a) => structuredClone(a));
    try { return await fn(cols); } catch (e) {
      arreglos.forEach((a, i) => a.splice(0, a.length, ...snap[i]!));
      throw e;
    }
  };
}

/** Código del ErrorNegocio, "ok" si no falló, o "otro:<mensaje>". */
export const codigo = async (p: Promise<unknown>) => {
  try { await p; return "ok"; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : `otro:${(e as Error).message}`; }
};
