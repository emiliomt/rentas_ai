import { describe, expect, it } from "vitest";
import type { Actor, Repositorio } from "./tipos";
import { repositorioMongo, filtroDeAlcance, type ColeccionLike } from "./mongo";
import { repositorioSupabase } from "./supabase";
import { docDeConfiguracionFila, docDePropietarioFila, huella, type FilaConfiguracion, type FilaPropietario } from "./transformar";
import type { SupabaseClient } from "@supabase/supabase-js";

const base = { telefono: null, rfc: null, clabe: null, comision_colocacion: 0, comision_tope: null as number | string | null };
const FILAS: FilaPropietario[] = [
  { ...base, id: "a1", nombre: "Zoe Ruiz", email: "zoe@x.mx", tipo_comision: "porcentaje", comision_valor: "5.00" },
  { ...base, id: "a2", nombre: "Ana Soto", email: "ana@x.mx", tipo_comision: "fija", comision_valor: "450.00", comision_colocacion: "3000.00" },
  { ...base, id: "a3", nombre: "Luis Paz", email: "luis@x.mx", tipo_comision: "porcentaje_con_tope", comision_valor: 8, comision_tope: "5000.00", comision_colocacion: 4500 },
];
const CONFIG: FilaConfiguracion = { comision_default_pct: "5.00", dias_gracia: 3, dias_aviso_previo: 3 };

// --- colección Mongo en memoria (equivalencia, $in, $and) ---
type Doc = Record<string, unknown>;
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(d[k]);
    return d[k] === v;
  });
const coleccion = <T extends Doc>(docs: T[]): ColeccionLike<T> => ({
  find: (f) => ({ toArray: async () => docs.filter((d) => coincide(d, f)) }),
  findOne: async (f) => docs.find((d) => coincide(d, f)) ?? null,
});

// --- Supabase en memoria que emula RLS según el actor ---
function supabaseFalso(actor: Actor): SupabaseClient {
  const visibles = () => FILAS.filter((f) => actor.rol === "admin" || f.id === actor.propietarioId);
  const constructor = (tabla: string) => {
    let filas: unknown[] = tabla === "propietarios" ? visibles() : [CONFIG];
    const q = {
      select: () => q,
      order: () => q,
      eq: (col: string, v: unknown) => { filas = filas.filter((r) => (r as Doc)[col] === v || col === "id" && tabla === "configuracion"); return q; },
      maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
      then: (ok: (r: unknown) => unknown) => ok({ data: filas, error: null }),
    };
    return q;
  };
  return { from: constructor } as unknown as SupabaseClient;
}

const fabricas: Record<string, (actor: Actor) => Repositorio> = {
  mongo: () => repositorioMongo({
    propietarios: coleccion(FILAS.map(docDePropietarioFila) as unknown as Doc[]) as never,
    configuracion: coleccion([docDeConfiguracionFila(CONFIG)] as unknown as Doc[]) as never,
  }),
  supabase: (actor) => repositorioSupabase(supabaseFalso(actor)),
};

const admin: Actor = { rol: "admin" };
const dueno = (id: string): Actor => ({ rol: "propietario", propietarioId: id });

for (const [nombre, fabrica] of Object.entries(fabricas)) {
  describe(`contrato de datos · ${nombre}`, () => {
    it("admin ve a todos, ordenados por nombre", async () => {
      const r = await fabrica(admin).propietarios.listar(admin);
      expect(r.map((p) => p.id)).toEqual(["a2", "a3", "a1"]);
    });
    it("propietario solo ve el suyo en listar y obtener", async () => {
      const a = dueno("a1");
      const r = fabrica(a);
      expect((await r.propietarios.listar(a)).map((p) => p.id)).toEqual(["a1"]);
      expect(await r.propietarios.obtener(a, "a1")).not.toBeNull();
      expect(await r.propietarios.obtener(a, "a2")).toBeNull();
    });
    it("actor propietario sin id no ve nada", async () => {
      const a = { rol: "propietario", propietarioId: "" } as Actor;
      expect(await fabrica(a).propietarios.listar(a)).toEqual([]);
    });
    it("el modelo de comisión se conserva exacto en los tres tipos", async () => {
      const r = fabrica(admin).propietarios;
      expect(await r.obtener(admin, "a1")).toMatchObject({ tipoComision: "porcentaje", comisionValor: 5, comisionTope: null, comisionColocacion: 0 });
      expect(await r.obtener(admin, "a2")).toMatchObject({ tipoComision: "fija", comisionValor: 450, comisionTope: null, comisionColocacion: 3000 });
      expect(await r.obtener(admin, "a3")).toMatchObject({ tipoComision: "porcentaje_con_tope", comisionValor: 8, comisionTope: 5000, comisionColocacion: 4500 });
    });
    it("configuración", async () => {
      expect(await fabrica(admin).configuracion.obtener()).toEqual({ comisionDefaultPct: 5, diasGracia: 3, diasAvisoPrevio: 3 });
    });
  });
}

describe("paridad entre implementaciones", () => {
  it("devuelven exactamente lo mismo", async () => {
    const a = await fabricas.mongo!(admin).propietarios.listar(admin);
    const b = await fabricas.supabase!(admin).propietarios.listar(admin);
    expect(huella(a)).toBe(huella(b));
  });
});

describe("filtroDeAlcance (sustituto de RLS)", () => {
  it("nunca devuelve filtro vacío para un propietario", () => {
    expect(filtroDeAlcance(admin)).toEqual({});
    expect(filtroDeAlcance(dueno("x"))).toEqual({ _id: "x" });
    expect(filtroDeAlcance({ rol: "propietario", propietarioId: "" })).not.toEqual({});
    expect(filtroDeAlcance({ rol: "x" } as unknown as Actor)).not.toEqual({});
  });
});

describe("huella", () => {
  it("ignora el orden de claves", () => {
    expect(huella({ a: 1, b: { c: 2, d: 3 } })).toBe(huella({ b: { d: 3, c: 2 }, a: 1 }));
    expect(huella({ a: 1 })).not.toBe(huella({ a: 2 }));
  });
});
