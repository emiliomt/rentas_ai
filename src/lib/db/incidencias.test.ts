import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import { col, codigo, transaccional } from "./doble-coleccion";
import { repositorioIncidenciasMongo, type ColeccionesInc, type DocIncidencia } from "./incidencias-mongo";
import { repositorioIncidenciasSupabase } from "./incidencias-supabase";
import { huella } from "./transformar";
import type { DocBitacora } from "./pagos-mongo";

const admin: Actor = { rol: "admin" };
const persona: Ejecutor = { tipo: "usuario", id: "u-1" };
const agente: Ejecutor = { tipo: "agente", id: "agent:n8n" };

function mundo(hoy = "2026-04-25", fallaBitacora = false) {
  const incidencias: DocIncidencia[] = [], bitacora: DocBitacora[] = [];
  const unidades = [
    { _id: "u1", propiedadId: "pr1", propietarioId: "o1", identificador: "A1", estado: "rentada" },
    { _id: "u2", propiedadId: "pr2", propietarioId: "o2", identificador: "B1", estado: "vacia" },
  ];
  const cols: ColeccionesInc = {
    incidencias: col(incidencias as never) as never, unidades: col(unidades as never) as never,
    accionesLog: col(bitacora as never, () => { if (fallaBitacora) throw new Error("bitácora caída"); }) as never,
  };
  const repo = repositorioIncidenciasMongo({ lectura: cols, enTransaccion: transaccional([incidencias as never, bitacora as never], cols), hoy: () => hoy, ahora: () => `${hoy}T12:00:00.000Z` });
  return { repo, incidencias, bitacora };
}

describe("incidencias · Mongo", () => {
  it("crea con propietario desnormalizado, estado abierta y bitácora (también un agente)", async () => {
    const w = mundo();
    const id = await w.repo.crear(agente, { unidadId: "u1", descripcion: "  Fuga en baño  ", prioridad: "alta", fotos: ["u1/a.jpg"] });
    expect(w.incidencias[0]).toMatchObject({ _id: id, propietarioId: "o1", descripcion: "Fuga en baño", prioridad: "alta", estado: "abierta", fecha: "2026-04-25", resueltaEn: null });
    expect(w.bitacora[0]).toMatchObject({ tipo: "incident_created", actorTipo: "agente", actorId: "agent:n8n", unidadId: "u1", minutos: 5, payload: { prioridad: "alta", fotos: 1 } });
    expect(w.incidencias[0]!.prioridad).toBe("alta");
    expect((await w.repo.crear(persona, { unidadId: "u1", descripcion: "x" }).then(() => w.incidencias[1]))!.prioridad).toBe("media");
  });
  it("valida entrada y no deja nada si falla", async () => {
    const w = mundo();
    expect(await codigo(w.repo.crear(persona, { unidadId: "nada", descripcion: "x" }))).toBe("no_encontrado");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", descripcion: "   " }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", descripcion: "x".repeat(2001) }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", descripcion: "x", fotos: Array(11).fill("f") }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", descripcion: "x" }, -1))).toBe("datos_invalidos");
    expect(w.incidencias).toHaveLength(0);
    expect(w.bitacora).toHaveLength(0);
  });
  it("resolver/cerrar fija resueltaEn; reabrir lo limpia; las fotos se conservan si no se mandan", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", descripcion: "Foco", fotos: ["u1/f.jpg"] });
    await w.repo.actualizar(persona, id, { descripcion: "Foco", prioridad: "baja", estado: "resuelta" });
    expect(w.incidencias[0]).toMatchObject({ estado: "resuelta", resueltaEn: "2026-04-25", fotos: ["u1/f.jpg"] });
    await w.repo.actualizar(persona, id, { descripcion: "Foco", prioridad: "baja", estado: "cerrada", fotos: [] });
    expect(w.incidencias[0]).toMatchObject({ estado: "cerrada", resueltaEn: "2026-04-25", fotos: [] }); // coalesce: conserva la fecha original
    await w.repo.actualizar(persona, id, { descripcion: "Foco", prioridad: "media", estado: "en_proceso" });
    expect(w.incidencias[0]!.resueltaEn).toBeNull();
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "incident_updated", minutos: 2, payload: { estado_antes: "cerrada", estado_despues: "en_proceso", prioridad_antes: "baja", prioridad_despues: "media" } });
    expect(await codigo(w.repo.actualizar(persona, "nada", { descripcion: "x", prioridad: "baja", estado: "abierta" }))).toBe("no_encontrado");
    expect(await codigo(w.repo.actualizar(persona, id, { descripcion: "", prioridad: "baja", estado: "abierta" }))).toBe("datos_invalidos");
  });
  it("eliminar deja bitácora; es atómico", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", descripcion: "x" });
    await w.repo.eliminar(persona, id);
    expect(w.incidencias).toHaveLength(0);
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "incident_deleted", minutos: 1 });
    expect(await codigo(w.repo.eliminar(persona, id))).toBe("no_encontrado");
    const f = mundo("2026-04-25", true);
    expect(await codigo(f.repo.crear(persona, { unidadId: "u1", descripcion: "x" }))).toContain("otro:bitácora");
    expect(f.incidencias).toHaveLength(0);
  });
  it("cada propietario solo ve lo suyo", async () => {
    const w = mundo();
    await w.repo.crear(persona, { unidadId: "u1", descripcion: "a" });
    await w.repo.crear(persona, { unidadId: "u2", descripcion: "b" });
    const o1: Actor = { rol: "propietario", propietarioId: "o1" };
    expect((await w.repo.listar(o1)).map((i) => i.descripcion)).toEqual(["a"]);
    expect(await w.repo.obtener(o1, w.incidencias[1]!._id)).toBeNull();
    expect(await w.repo.listar({ rol: "propietario", propietarioId: "" })).toEqual([]);
    expect(await w.repo.listar(admin, { unidadId: "u2" })).toHaveLength(1);
    expect(await w.repo.listar(admin, { estado: "cerrada" })).toHaveLength(0);
  });
});

describe("incidencias · Supabase", () => {
  it("manda cada función con sus parámetros y la lectura coincide con Mongo", async () => {
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const w = mundo();
    await w.repo.crear(persona, { unidadId: "u1", descripcion: "Fuga", prioridad: "alta", fotos: ["u1/a.jpg"] });
    const d = w.incidencias[0]!;
    const fila = { id: d._id, unidad_id: d.unidadId, descripcion: d.descripcion, prioridad: d.prioridad, estado: d.estado, fotos: d.fotos, fecha: d.fecha, resuelta_en: null, unidades: { propiedades: { propietario_id: "o1" } } };
    const sb = {
      rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: "id-1", error: null }; },
      from: () => { const q = { select: () => q, order: () => q, eq: () => q, maybeSingle: async () => ({ data: fila, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: [fila], error: null }) }; return q; },
    } as unknown as SupabaseClient;
    const s = repositorioIncidenciasSupabase(sb);
    await s.crear(agente, { unidadId: "u1", descripcion: "x", fotos: ["f"] });
    await s.actualizar(persona, "i1", { descripcion: "x", prioridad: "baja", estado: "resuelta" });
    await s.eliminar(persona, "i1");
    expect(llamadas.map((l) => l.n)).toEqual(["create_incident", "update_incident", "delete_incident"]);
    expect(llamadas[0]!.a).toMatchObject({ p_unidad_id: "u1", p_prioridad: "media", p_fotos: ["f"], p_actor_id: "agent:n8n" });
    expect(llamadas[1]!.a).toMatchObject({ p_incidencia_id: "i1", p_estado: "resuelta", p_fotos: null });
    expect(huella(await s.listar(admin))).toBe(huella(await w.repo.listar(admin)));
    expect(huella(await s.obtener(admin, d._id))).toBe(huella(await w.repo.obtener(admin, d._id)));
  });
});
