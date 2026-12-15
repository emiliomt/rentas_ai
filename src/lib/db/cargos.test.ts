import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import type { ColeccionEscritura } from "./cluster-mongo";
import { docDeContratoFila, type DocContrato, type FilaContrato } from "./cluster-transformar";
import { repositorioCargosMongo, type DocCargo, type EntradaBitacora } from "./cargos-mongo";
import { errorDeFuncion, repositorioCargosSupabase } from "./cargos-supabase";
import type { Ejecutor } from "./cargos-tipos";
import { huella } from "./transformar";

type Doc = Record<string, unknown> & { _id: string };
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(d[k]);
    return d[k] === v;
  });
function coleccion<T extends Doc>(docs: T[], opciones?: { falloInsert?: () => unknown }): ColeccionEscritura<T> {
  return {
    find: (f) => ({ toArray: async () => docs.filter((d) => coincide(d, f)).map((d) => structuredClone(d)) }),
    findOne: async (f) => { const d = docs.find((x) => coincide(x, f)); return d ? structuredClone(d) : null; },
    insertOne: async (d) => { const e = opciones?.falloInsert?.(); if (e) throw e; docs.push(structuredClone(d)); },
    replaceOne: async (f, d) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs[i] = structuredClone(d); },
    deleteOne: async (f) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs.splice(i, 1); },
  };
}

const K = (id: string, unidad: string, over: Partial<FilaContrato>): FilaContrato => ({
  id, unidad_id: unidad, inquilino_id: "i1", renta_mensual: 10000, deposito: 0, dia_pago: 5, fecha_inicio: "2026-01-01", fecha_fin: "2026-12-31",
  archivo_pdf: null, estado: "activo", tiene_garantia: false, garantia_pct: null, garantia_tope_meses: null, proveedor_garantia: null,
  poliza_numero: null, poliza_vigencia: null, clabe_referencia: null, clabe_proveedor: null, ...over,
});
const CONTRATOS: DocContrato[] = [
  docDeContratoFila(K("k1", "u1", {}), "o1"),
  docDeContratoFila(K("k2", "u2", { renta_mensual: "8500.50", dia_pago: 28 }), "o2"),
  docDeContratoFila(K("k3", "u3", { fecha_inicio: "2026-03-10" }), "o1"),             // vence 5-mar < inicio → omitido
  docDeContratoFila(K("k4", "u4", { estado: "borrador" }), "o1"),                     // no activo
];
const admin: Actor = { rol: "admin" };
const usuario: Ejecutor = { tipo: "usuario", id: "00000000-0000-0000-0000-000000000001" };

function montar(opts?: { hoy?: string; pagos?: Record<string, number>; falloInsert?: () => unknown }) {
  const cargos: DocCargo[] = [];
  const bitacora: EntradaBitacora[] = [];
  const pagos = { ...(opts?.pagos ?? {}) };
  const borrados: string[] = [];
  const repo = repositorioCargosMongo(
    { cargos: coleccion(cargos as never, { falloInsert: opts?.falloInsert }) as never, contratos: coleccion(structuredClone(CONTRATOS) as never) as never },
    {
      pagadoPorCargo: async (ids) => new Map(ids.filter((i) => pagos[i] != null).map((i) => [i, pagos[i]!])),
      diasGracia: async () => 3, hoy: () => opts?.hoy ?? "2026-03-20",
      bitacora: async (e) => { bitacora.push(e); }, borrarRecordatorios: async (id) => { borrados.push(id); },
    },
  );
  return { repo, cargos, bitacora, pagos, borrados };
}
const codigo = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : `otro:${(e as Error).message}`; } };

describe("cargos · Mongo: generación (regla de generate_charges)", () => {
  it("crea para contratos activos dentro de vigencia, sin prorrateo, y omite el resto", async () => {
    const { repo, cargos, bitacora } = montar();
    expect(await repo.generar(usuario, "2026-03-01")).toEqual({ periodo: "2026-03-01", creados: 2, yaExistian: 0, omitidos: 1 });
    expect(cargos.map((c) => [c.contratoId, c.vence, c.montoCentavos, c.estado, c.propietarioId, c.unidadId])).toEqual([
      ["k1", "2026-03-05", 1000000, "pendiente", "o1", "u1"], ["k2", "2026-03-28", 850050, "pendiente", "o2", "u2"],
    ]);
    expect(bitacora.map((b) => b.tipo)).toEqual(["charge_created", "charge_created", "charges_generated"]);
    expect(bitacora.at(-1)).toMatchObject({ minutos: 5, payload: { creados: 2, ya_existian: 0, omitidos: 1, contratos: ["k1", "k2"] } });
  });
  it("es idempotente y no registra bitácora si no creó nada", async () => {
    const { repo, bitacora } = montar();
    await repo.generar(usuario, "2026-03-01");
    const n = bitacora.length;
    expect(await repo.generar(usuario, "2026-03-01")).toMatchObject({ creados: 0, yaExistian: 2, omitidos: 1 });
    expect(bitacora.length).toBe(n);
  });
  it("una carrera (índice único, código 11000) cuenta como ya existente, no como error", async () => {
    let n = 0;
    const { repo } = montar({ falloInsert: () => (n++ === 0 ? { code: 11000 } : null) });
    expect(await repo.generar(usuario, "2026-03-01")).toMatchObject({ creados: 1, yaExistian: 1 });
  });
  it("rechaza periodos que no son día 1 y meses futuros", async () => {
    const { repo } = montar();
    expect(await codigo(repo.generar(usuario, "2026-03-02"))).toBe("periodo_invalido");
    expect(await codigo(repo.generar(usuario, "2026-04-01"))).toBe("periodo_invalido");
    expect(await codigo(repo.generar(usuario, "2026-03-01"))).toBe("ok");
  });
});

describe("cargos · Mongo: actualizar, eliminar y estados", () => {
  it("actualizar recalcula el estado y respeta lo ya pagado", async () => {
    const { repo, cargos, bitacora, pagos } = montar();
    await repo.generar(usuario, "2026-03-01");
    const id = cargos[0]!._id;
    pagos[id] = 400000;
    expect(await codigo(repo.actualizar(usuario, id, { monto: 3999, vence: "2026-03-05" }))).toBe("monto_menor_pagado");
    await repo.actualizar(usuario, id, { monto: 4000, vence: "2026-03-30" });
    expect(cargos[0]).toMatchObject({ montoCentavos: 400000, vence: "2026-03-30", estado: "pagado" });
    expect(bitacora.at(-1)).toMatchObject({ tipo: "charge_updated", minutos: 2, payload: { monto_antes: 10000, monto_despues: 4000, vence_despues: "2026-03-30" } });
    expect(await codigo(repo.actualizar(usuario, id, { monto: 0, vence: "2026-03-30" }))).toBe("datos_invalidos");
    expect(await codigo(repo.actualizar(usuario, "nada", { monto: 5, vence: "2026-03-30" }))).toBe("no_encontrado");
  });
  it("eliminar: no con pagos; sí sin pagos, limpiando recordatorios", async () => {
    const { repo, cargos, pagos, borrados, bitacora } = montar();
    await repo.generar(usuario, "2026-03-01");
    const [a, b] = [cargos[0]!._id, cargos[1]!._id];
    pagos[a] = 100;
    expect(await codigo(repo.eliminar(usuario, a))).toBe("dependientes");
    await repo.eliminar(usuario, b);
    expect(borrados).toEqual([b]);
    expect(cargos.map((c) => c._id)).toEqual([a]);
    expect(bitacora.at(-1)).toMatchObject({ tipo: "charge_deleted", minutos: 1, payload: { periodo: "2026-03-01", monto: 8500.5 } });
    expect(await codigo(repo.eliminar(usuario, b))).toBe("no_encontrado");
  });
  it("cron: pasa a vencido tras la gracia, a parcial con pagos, y bitácora solo si cambió algo", async () => {
    const m = montar({ hoy: "2026-03-20" });
    await m.repo.generar(usuario, "2026-03-01");
    m.pagos[m.cargos[0]!._id] = 100; // k1 vence 5-mar, gracia 3 → 20-mar ya vencido (aunque parcial)
    expect(await m.repo.actualizarEstados()).toBe(1);
    expect(m.cargos.map((c) => c.estado)).toEqual(["vencido", "pendiente"]);
    const n = m.bitacora.length;
    expect(await m.repo.actualizarEstados()).toBe(0);
    expect(m.bitacora.length).toBe(n);
    expect(m.bitacora.at(-1)).toMatchObject({ tipo: "charge_states_updated", payload: { actualizados: 1 } });
  });
  it("cron: un cargo pagado ya no se toca", async () => {
    const m = montar();
    await m.repo.generar(usuario, "2026-03-01");
    m.cargos[0]!.estado = "pagado";
    m.cargos[0]!.vence = "2020-01-01";
    expect(await m.repo.actualizarEstados()).toBe(0); // el pagado no se toca y el otro sigue pendiente
    expect(m.cargos[0]!.estado).toBe("pagado");
  });
});

describe("cargos · Mongo: lectura y aislamiento", () => {
  it("cada propietario ve solo sus cargos; el saldo sale del puerto de pagos", async () => {
    const { repo, cargos, pagos } = montar();
    await repo.generar(usuario, "2026-03-01");
    pagos[cargos[0]!._id] = 250050;
    expect((await repo.listar({ rol: "propietario", propietarioId: "o1" })).map((c) => c.contratoId)).toEqual(["k1"]);
    expect((await repo.listar({ rol: "propietario", propietarioId: "o2" })).map((c) => c.contratoId)).toEqual(["k2"]);
    expect(await repo.listar({ rol: "propietario", propietarioId: "" })).toEqual([]);
    expect(await repo.obtener({ rol: "propietario", propietarioId: "o2" }, cargos[0]!._id)).toBeNull();
    const [k1] = await repo.listar(admin, { contratoId: "k1" });
    expect(k1).toMatchObject({ monto: 10000, pagado: 2500.5, periodo: "2026-03-01" });
    expect((await repo.listar(admin, { estado: "vencido" })).length).toBe(0);
  });
});

describe("cargos · paridad de lectura con Supabase y mapeo de errores", () => {
  it("mismo resultado en listar/obtener", async () => {
    const m = montar();
    await m.repo.generar(usuario, "2026-03-01");
    m.pagos[m.cargos[0]!._id] = 250050;
    const unidadDe = (c: string) => CONTRATOS.find((k) => k._id === c)!;
    const filas = m.cargos.map((c) => ({
      id: c._id, contrato_id: c.contratoId, periodo: c.periodo, monto: c.montoCentavos / 100, vence: c.vence, estado: c.estado, recordatorios_enviados: 0,
      pagos: m.pagos[c._id] ? [{ monto: 1000 }, { monto: (m.pagos[c._id]! - 100000) / 100 }] : [],
      contratos: { unidad_id: unidadDe(c.contratoId).unidadId, unidades: { propiedades: { propietario_id: unidadDe(c.contratoId).propietarioId } } },
    }));
    const sb = { from: () => {
      let r = [...filas] as Record<string, unknown>[];
      const q = { select: () => q, order: () => q, eq: (c: string, v: unknown) => { r = r.filter((x) => x[c] === v); return q; }, maybeSingle: async () => ({ data: r[0] ?? null, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: r, error: null }) };
      return q;
    } } as unknown as SupabaseClient;
    const s = repositorioCargosSupabase(sb);
    expect(huella(await s.listar(admin))).toBe(huella(await m.repo.listar(admin)));
    expect(huella(await s.obtener(admin, m.cargos[1]!._id))).toBe(huella(await m.repo.obtener(admin, m.cargos[1]!._id)));
  });
  it("errorDeFuncion usa los mismos códigos", () => {
    const c = (message: string, code = "P0001") => { const e = errorDeFuncion({ code, message }); return e instanceof ErrorNegocio ? e.codigo : "otro"; };
    expect(c("El periodo debe ser el primer día del mes")).toBe("periodo_invalido");
    expect(c("No se generan cargos de meses futuros")).toBe("periodo_invalido");
    expect(c("El cargo no existe")).toBe("no_encontrado");
    expect(c("Ya se pagó más que eso: el monto no puede ser menor a $4.00")).toBe("monto_menor_pagado");
    expect(c("Este cargo ya tiene pagos y no se puede eliminar. Quita primero los pagos.")).toBe("dependientes");
    expect(c("El monto debe ser mayor a 0")).toBe("datos_invalidos");
    expect(c("x", "42501")).toBe("sin_permiso");
    expect(c("boom", "XX000")).toBe("otro");
  });
});
