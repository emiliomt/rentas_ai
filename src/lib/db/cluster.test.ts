import { digitoVerificadorClabe } from "@/lib/clabe";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import { ErrorNegocio, type EntradaContrato, type RepositorioCluster } from "./cluster-tipos";
import { repositorioClusterMongo, type ColeccionEscritura } from "./cluster-mongo";
import { repositorioClusterSupabase, errorDeDb } from "./cluster-supabase";
import {
  docDeContratoFila, docDeInquilinoFila, docDePropiedadFila, docDeUnidadFila,
  type FilaContrato, type FilaInquilino, type FilaPropiedad, type FilaUnidad,
} from "./cluster-transformar";
import { huella } from "./transformar";

type Doc = Record<string, unknown> & { _id: string };
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    const val = k.split(".").reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], d);
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(val);
    return val === v;
  });
function coleccion<T extends Doc>(docs: T[]): ColeccionEscritura<T> {
  return {
    find: (f) => ({ toArray: async () => docs.filter((d) => coincide(d, f)).map((d) => structuredClone(d)) }),
    findOne: async (f) => { const d = docs.find((x) => coincide(x, f)); return d ? structuredClone(d) : null; },
    insertOne: async (d) => { docs.push(structuredClone(d)); },
    replaceOne: async (f, d) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs[i] = structuredClone(d); },
    deleteOne: async (f) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs.splice(i, 1); },
  };
}

const PROPS: FilaPropiedad[] = [
  { id: "pr1", nombre: "Torre Sur", direccion: "Calle 1", ciudad: "Monterrey", propietario_id: "o1" },
  { id: "pr2", nombre: "Casas Norte", direccion: "Calle 2", ciudad: "Monterrey", propietario_id: "o2" },
];
const UNIS: FilaUnidad[] = [
  { id: "u1", propiedad_id: "pr1", identificador: "A1", estado: "rentada" },
  { id: "u2", propiedad_id: "pr1", identificador: "A2", estado: "vacia" },
  { id: "u3", propiedad_id: "pr2", identificador: "B1", estado: "vacia" },
];
const INQS: FilaInquilino[] = [
  { id: "i1", nombre: "Marta", telefono: null, email: null, aval_texto: null, aval_archivo: null },
  { id: "i2", nombre: "Raúl", telefono: "81", email: "r@x.mx", aval_texto: null, aval_archivo: null },
];
const CONT: FilaContrato[] = [
  { id: "k1", unidad_id: "u1", inquilino_id: "i1", renta_mensual: "12000.50", deposito: 12000, dia_pago: 5, fecha_inicio: "2026-01-01", fecha_fin: "2026-12-31", archivo_pdf: null, estado: "activo", tiene_garantia: true, garantia_pct: "50.00", garantia_tope_meses: 3, proveedor_garantia: "Demo", poliza_numero: "P1", poliza_vigencia: "2027-01-01", clabe_referencia: "012345678901234567", clabe_proveedor: "mock" },
  { id: "k2", unidad_id: "u3", inquilino_id: "i2", renta_mensual: 8000, deposito: 0, dia_pago: 1, fecha_inicio: "2026-02-01", fecha_fin: "2026-06-30", archivo_pdf: null, estado: "borrador", tiene_garantia: false, garantia_pct: null, garantia_tope_meses: null, proveedor_garantia: null, poliza_numero: null, poliza_vigencia: null, clabe_referencia: null, clabe_proveedor: null },
];
const dueñoDe = (uid: string) => PROPS.find((p) => p.id === UNIS.find((u) => u.id === uid)!.propiedad_id)!.propietario_id;

function nuevoMongo(dependientes: string[] = [], bitacora?: NonNullable<Parameters<typeof repositorioClusterMongo>[1]["bitacora"]>) {
  const unidades = UNIS.map((u) => docDeUnidadFila(u, dueñoDe(u.id)));
  const contratos = CONT.map((c) => docDeContratoFila(c, dueñoDe(c.unidad_id)));
  const repo = repositorioClusterMongo({
    propiedades: coleccion(PROPS.map(docDePropiedadFila) as never), unidades: coleccion(unidades as never),
    inquilinos: coleccion(INQS.map(docDeInquilinoFila) as never), contratos: coleccion(contratos as never),
  }, { tieneDependientes: async (id) => dependientes.includes(id), bitacora });
  return { repo, unidades, contratos };
}

const admin: Actor = { rol: "admin" };
const dueno = (id: string): Actor => ({ rol: "propietario", propietarioId: id });
const NUEVO: EntradaContrato = {
  unidadId: "u2", inquilinoId: "i2", rentaMensual: 9000, deposito: 9000, diaPago: 10, fechaInicio: "2026-03-01", fechaFin: "2027-02-28", estado: "activo",
  tieneGarantia: false, garantiaPct: null, garantiaTopeMeses: null, proveedorGarantia: null, polizaNumero: null, polizaVigencia: null,
};
const codigo = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : `otro:${(e as Error).message}`; } };

describe("clúster contratos · Mongo: lectura y aislamiento", () => {
  it("admin ve todo; cada propietario solo lo suyo (contratos, unidades, propiedades, inquilinos)", async () => {
    const { repo } = nuevoMongo();
    expect((await repo.contratos.listar(admin)).map((c) => c.id)).toEqual(["k2", "k1"]); // por fecha_fin
    const o1 = dueno("o1"), o2 = dueno("o2");
    expect((await repo.contratos.listar(o1)).map((c) => c.id)).toEqual(["k1"]);
    expect((await repo.contratos.listar(o2)).map((c) => c.id)).toEqual(["k2"]);
    expect(await repo.contratos.obtener(o1, "k2")).toBeNull();
    expect((await repo.unidades.listar(o1)).map((u) => u.id)).toEqual(["u1", "u2"]);
    expect((await repo.propiedades.listar(o2)).map((p) => p.id)).toEqual(["pr2"]);
    expect((await repo.inquilinos.listar(o1)).map((i) => i.id)).toEqual(["i1"]);
    expect(await repo.inquilinos.obtener(o1, "i2")).toBeNull();
    expect((await repo.inquilinos.listar(admin)).length).toBe(2);
  });
  it("un actor propietario sin id no ve nada", async () => {
    const { repo } = nuevoMongo();
    const a = { rol: "propietario", propietarioId: "" } as Actor;
    expect(await repo.contratos.listar(a)).toEqual([]);
    expect(await repo.unidades.listar(a)).toEqual([]);
  });
  it("listar trae nombres y filtra por estado; dinero exacto", async () => {
    const { repo } = nuevoMongo();
    const [k1] = await repo.contratos.listar(admin, { estado: "activo" });
    expect(k1).toMatchObject({ id: "k1", unidadIdentificador: "A1", propiedadNombre: "Torre Sur", inquilinoNombre: "Marta", rentaMensual: 12000.5, garantiaPct: 50, tieneGarantia: true, clabeReferencia: "012345678901234567" });
  });
});

describe("clúster contratos · Mongo: reglas de negocio", () => {
  it("solo admin escribe", async () => {
    const { repo } = nuevoMongo();
    expect(await codigo(repo.contratos.crear(dueno("o1"), NUEVO))).toBe("sin_permiso");
    expect(await codigo(repo.contratos.actualizar(dueno("o1"), "k1", { diaPago: 3 }))).toBe("sin_permiso");
    expect(await codigo(repo.contratos.eliminar(dueno("o1"), "k1"))).toBe("sin_permiso");
  });
  it("crear activo marca la unidad rentada y desnormaliza el propietario", async () => {
    const { repo, unidades } = nuevoMongo();
    const c = await repo.contratos.crear(admin, NUEVO);
    expect(c.propietarioId).toBe("o1");
    expect(unidades.find((u) => u._id === "u2")!.estado).toBe("rentada");
    expect(c.clabeReferencia).toBeNull();
  });
  it("una unidad no puede tener dos contratos activos", async () => {
    const { repo } = nuevoMongo();
    expect(await codigo(repo.contratos.crear(admin, { ...NUEVO, unidadId: "u1" }))).toBe("activo_duplicado");
    const b = await repo.contratos.crear(admin, { ...NUEVO, unidadId: "u1", estado: "borrador" });
    expect(await codigo(repo.contratos.actualizar(admin, b.id, { estado: "activo" }))).toBe("activo_duplicado");
  });
  it("terminar el contrato activo libera la unidad; eliminar también", async () => {
    const { repo, unidades } = nuevoMongo();
    await repo.contratos.actualizar(admin, "k1", { estado: "terminado" });
    expect(unidades.find((u) => u._id === "u1")!.estado).toBe("vacia");
    await repo.contratos.actualizar(admin, "k1", { estado: "activo" });
    expect(unidades.find((u) => u._id === "u1")!.estado).toBe("rentada");
    await repo.contratos.eliminar(admin, "k1");
    expect(unidades.find((u) => u._id === "u1")!.estado).toBe("vacia");
  });
  it("mover un contrato activo a otra unidad sincroniza ambas", async () => {
    const { repo, unidades } = nuevoMongo();
    const c = await repo.contratos.actualizar(admin, "k1", { unidadId: "u2" });
    expect(c.propietarioId).toBe("o1");
    expect(unidades.find((u) => u._id === "u1")!.estado).toBe("vacia");
    expect(unidades.find((u) => u._id === "u2")!.estado).toBe("rentada");
  });
  it("no toca unidades en mantenimiento", async () => {
    const { repo, unidades } = nuevoMongo();
    unidades.find((u) => u._id === "u3")!.estado = "mantenimiento";
    await repo.contratos.actualizar(admin, "k2", { estado: "cancelado" });
    expect(unidades.find((u) => u._id === "u3")!.estado).toBe("mantenimiento");
  });
  it("con historial de cargos/pagos no se elimina", async () => {
    const { repo } = nuevoMongo(["k1"]);
    expect(await codigo(repo.contratos.eliminar(admin, "k1"))).toBe("dependientes");
    expect((await repo.contratos.obtener(admin, "k1"))).not.toBeNull();
  });
  it("valida datos como los check de Postgres", async () => {
    const { repo } = nuevoMongo();
    for (const mal of [{ rentaMensual: 0 }, { deposito: -1 }, { diaPago: 29 }, { fechaFin: "2026-03-01" }, { garantiaPct: 101, tieneGarantia: true }, { polizaNumero: "X" }]) {
      expect(await codigo(repo.contratos.crear(admin, { ...NUEVO, estado: "borrador", ...mal }))).toBe("datos_invalidos");
    }
    expect(await codigo(repo.contratos.crear(admin, { ...NUEVO, unidadId: "nada" }))).toBe("datos_invalidos");
    expect(await codigo(repo.contratos.actualizar(admin, "zzz", { diaPago: 2 }))).toBe("no_encontrado");
  });
  it("actualizar nunca cambia la CLABE; solo asignarClabe, con unicidad", async () => {
    const { repo } = nuevoMongo();
    const c = await repo.contratos.actualizar(admin, "k1", { diaPago: 7, ...({ clabeReferencia: "999999999999999999" } as object) });
    expect(c).toMatchObject({ diaPago: 7, clabeReferencia: "012345678901234567" });
    const valida = (p17: string) => p17 + digitoVerificadorClabe(p17);
    const c1 = valida("11234567890123456"), c2 = valida("21234567890123456");
    await repo.contratos.asignarClabe(admin, "k2", c1, " mock ");
    expect((await repo.contratos.obtener(admin, "k2"))!).toMatchObject({ clabeReferencia: c1, clabeProveedor: "mock" });
    await repo.contratos.asignarClabe(admin, "k2", c1, "mock"); // idempotente
    expect(await codigo(repo.contratos.asignarClabe(admin, "k2", c2, "mock"))).toBe("datos_invalidos"); // ya tiene otra
    expect(await codigo(repo.contratos.asignarClabe(admin, "k1", c1, "mock"))).toBe("datos_invalidos"); // k1 ya tiene la suya
    expect(await codigo(repo.contratos.asignarClabe(admin, "k2", c1.slice(0, 17) + ((Number(c1[17]) + 1) % 10), "mock"))).toBe("datos_invalidos"); // dígito verificador
    expect(await codigo(repo.contratos.asignarClabe(admin, "nada", c2, "mock"))).toBe("no_encontrado");
    expect(await codigo(repo.contratos.asignarClabe(admin, "k2", "123", "mock"))).toBe("datos_invalidos");
  });
});

describe("clúster contratos · paridad de lectura Mongo ↔ Supabase", () => {
  function supabaseFalso(): SupabaseClient {
    const tablas: Record<string, unknown[]> = {
      propiedades: PROPS, inquilinos: INQS,
      unidades: UNIS.map((u) => ({ ...u, propiedades: { propietario_id: dueñoDe(u.id), nombre: PROPS.find((p) => p.id === u.propiedad_id)!.nombre } })),
      contratos: CONT.map((c) => {
        const u = UNIS.find((x) => x.id === c.unidad_id)!;
        return { ...c, unidades: { identificador: u.identificador, propiedades: { nombre: PROPS.find((p) => p.id === u.propiedad_id)!.nombre, propietario_id: dueñoDe(u.id) } }, inquilinos: { nombre: INQS.find((i) => i.id === c.inquilino_id)!.nombre } };
      }),
    };
    return { from: (t: string) => {
      let filas = [...(tablas[t] ?? [])] as Record<string, unknown>[];
      const q = {
        select: () => q,
        order: (col: string) => { filas.sort((a, b) => String(a[col]).localeCompare(String(b[col]))); return q; },
        eq: (c: string, v: unknown) => { filas = filas.filter((r) => r[c] === v); return q; },
        maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
        then: (ok: (r: unknown) => unknown) => ok({ data: filas, error: null }),
      };
      return q;
    } } as unknown as SupabaseClient;
  }
  it("listar y obtener devuelven lo mismo", async () => {
    const m = nuevoMongo().repo, s: RepositorioCluster = repositorioClusterSupabase(supabaseFalso());
    expect(huella(await s.contratos.listar(admin))).toBe(huella(await m.contratos.listar(admin)));
    expect(huella(await s.contratos.obtener(admin, "k1"))).toBe(huella(await m.contratos.obtener(admin, "k1")));
    expect(huella(await s.inquilinos.listar(admin))).toBe(huella(await m.inquilinos.listar(admin)));
    expect(huella(await s.propiedades.listar(admin))).toBe(huella(await m.propiedades.listar(admin)));
    expect(huella(await s.unidades.listar(admin))).toBe(huella(await m.unidades.listar(admin)));
  });
});

describe("errorDeDb (Supabase → mismos códigos que Mongo)", () => {
  const cod = (e: { code?: string; message: string }) => { const r = errorDeDb(e); return r instanceof ErrorNegocio ? r.codigo : "otro"; };
  it("mapea constraints y triggers", () => {
    expect(cod({ code: "23505", message: 'duplicate key value violates unique constraint "contratos_unidad_activo_uniq"' })).toBe("activo_duplicado");
    expect(cod({ code: "23503", message: 'update or delete on table "contratos" violates foreign key constraint' })).toBe("dependientes");
    expect(cod({ code: "42501", message: "permission denied" })).toBe("sin_permiso");
    expect(cod({ code: "P0001", message: "La CLABE solo se asigna con assign_clabe()" })).toBe("clabe_protegida");
    expect(cod({ code: "23514", message: "check" })).toBe("datos_invalidos");
    expect(cod({ code: "XX000", message: "boom" })).toBe("otro");
  });
});

describe("asignarClabe · bitácora", () => {
  it("registra clabe_assigned con quién la asignó; la repetición idempotente no registra de nuevo", async () => {
    const eventos: { tipo: string; unidadId: string; contratoId: string; minutos: number; payload: Record<string, unknown>; ejecutor: { id: string | null } }[] = [];
    const { repo } = nuevoMongo([], async (e) => { eventos.push(e); });
    const clabe = "11234567890123456" + digitoVerificadorClabe("11234567890123456");
    const ejecutor = { tipo: "usuario" as const, id: "u-1" };
    await repo.contratos.asignarClabe(admin, "k2", clabe, "", { ejecutor });
    await repo.contratos.asignarClabe(admin, "k2", clabe, "", { ejecutor });
    await repo.contratos.asignarClabe(admin, "k2", clabe, "mock"); // sin ejecutor: no registra
    expect(eventos).toEqual([{ tipo: "clabe_assigned", unidadId: "u3", contratoId: "k2", minutos: 2, payload: { clabe, proveedor: "mock" }, ejecutor }]);
  });
});
