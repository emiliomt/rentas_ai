import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import { col } from "./doble-coleccion";
import { MINUTOS_POR_ACCION } from "./bitacora-tipos";
import { accionDeDoc, repositorioBitacoraMongo, INDICES_BITACORA, VALIDADOR_BITACORA } from "./bitacora-mongo";
import { repositorioBitacoraSupabase } from "./bitacora-supabase";
import { huella } from "./transformar";
import type { DocBitacora } from "./pagos-mongo";

const admin: Actor = { rol: "admin" };
const doc = (n: number, o: Partial<DocBitacora> = {}): DocBitacora => ({
  _id: `a${String(n).padStart(2, "0")}`, tipo: "payment_registered", actorTipo: "usuario", actorId: "u-1", unidadId: "u1", contratoId: "k1", minutos: 3, aprobadoPor: null,
  payload: { n }, creadoEn: `2026-04-${String(n).padStart(2, "0")}T12:00:00.000Z`, ...o,
});
const datos = [
  doc(1), doc(2, { tipo: "incident_created", actorTipo: "agente", actorId: "agent:n8n", unidadId: "u2", contratoId: null, minutos: 5 }), doc(3, { tipo: "settlement_paid", minutos: 6, unidadId: null, contratoId: null }),
  doc(4, { actorTipo: "cron", actorId: "system:app", tipo: "charge_states_updated", minutos: 0 }), doc(5),
];

describe("tabla de minutos por acción", () => {
  it("coincide exactamente con action_minutes de las migraciones", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const sql: Record<string, number> = {};
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      for (const bloque of readFileSync(join(dir, f), "utf8").split(/insert into public\.action_minutes/i).slice(1)) {
        const valores = bloque.slice(0, bloque.indexOf(";"));
        for (const m of valores.matchAll(/\('([a-z_]+)',\s*([0-9.]+)\)/g)) sql[m[1]!] = Number(m[2]);
      }
    }
    expect(Object.keys(sql).length).toBeGreaterThan(40);
    expect(MINUTOS_POR_ACCION).toEqual(sql);
  });
});

describe("bitácora · Mongo", () => {
  const repo = () => repositorioBitacoraMongo(col(structuredClone(datos) as never) as never);
  it("lista lo más reciente primero, con límite y filtros", async () => {
    const r = repo();
    expect((await r.listar(admin)).map((a) => a.id)).toEqual(["a05", "a04", "a03", "a02", "a01"]);
    expect((await r.listar(admin, { limite: 2 })).map((a) => a.id)).toEqual(["a05", "a04"]);
    expect((await r.listar(admin, { limite: 0 })).length).toBe(1); // mínimo 1
    expect((await r.listar(admin, { unidadId: "u2" })).map((a) => a.id)).toEqual(["a02"]);
    expect((await r.listar(admin, { tipo: "payment_registered" })).map((a) => a.id)).toEqual(["a05", "a01"]);
    expect((await r.listar(admin, { contratoId: "k1" })).map((a) => a.id)).toEqual(["a05", "a04", "a01"]);
    expect((await r.listar(admin, { desde: "2026-04-02T00:00:00.000Z", hasta: "2026-04-04T00:00:00.000Z" })).map((a) => a.id)).toEqual(["a03", "a02"]); // hasta excluye
  });
  it("traduce el tipo de actor al de Postgres (human/agent)", async () => {
    const a = await repo().listar(admin);
    expect(a.map((x) => x.actorTipo)).toEqual(["human", "agent", "human", "agent", "human"]);
    expect(accionDeDoc(datos[1]!)).toMatchObject({ actorTipo: "agent", actorId: "agent:n8n", minutos: 5 });
  });
  it("resumen de minutos por tipo y por actor, con rango", async () => {
    const r = await repo().resumenMinutos(admin);
    expect(r).toMatchObject({ totalMinutos: 17, acciones: 5, porActor: { human: 12, agent: 5 } });
    expect(r.porTipo).toEqual([
      { tipo: "payment_registered", acciones: 2, minutos: 6 }, { tipo: "settlement_paid", acciones: 1, minutos: 6 }, { tipo: "incident_created", acciones: 1, minutos: 5 },
      { tipo: "charge_states_updated", acciones: 1, minutos: 0 },
    ]);
    expect((await repo().resumenMinutos(admin, { desde: "2026-04-03T00:00:00.000Z" })).totalMinutos).toBe(9);
  });
  it("el propietario no ve nada", async () => {
    const o: Actor = { rol: "propietario", propietarioId: "o1" };
    expect(await repo().listar(o)).toEqual([]);
    expect(await repo().resumenMinutos(o)).toEqual({ totalMinutos: 0, acciones: 0, porActor: { human: 0, agent: 0 }, porTipo: [] });
  });
  it("solo expone lectura (sin modificar ni borrar) y define índices y validador", () => {
    expect(Object.keys(repo()).sort()).toEqual(["listar", "resumenMinutos"]);
    expect(INDICES_BITACORA.map((i) => i.opciones.name)).toEqual(["log_creado_idx", "log_unidad_idx", "log_contrato_idx", "log_tipo_idx"]);
    expect(VALIDADOR_BITACORA.$jsonSchema.required).toContain("creadoEn");
  });
});

describe("bitácora · Supabase", () => {
  it("lectura y resumen idénticos a Mongo (incluida la paginación del resumen)", async () => {
    const filas = datos.map((d) => ({ id: d._id, unit_id: d.unidadId, contract_id: d.contratoId, actor_type: d.actorTipo === "usuario" ? "human" : "agent", actor_id: d.actorId, action_type: d.tipo, minutes: d.minutos, approved_by: d.aprobadoPor, payload: d.payload, created_at: d.creadoEn }));
    const llamadas: string[] = [];
    const sb = {
      from: () => {
        let r = [...filas] as Record<string, unknown>[], desc = false, lim = Infinity, rango: [number, number] | null = null;
        const q = {
          select: () => q, order: (c: string, o: { ascending: boolean }) => { if (c === "created_at") desc = !o.ascending; return q; },
          eq: (c: string, v: unknown) => { llamadas.push(`eq ${c}`); r = r.filter((x) => x[c] === v); return q; },
          gte: (c: string, v: string) => { r = r.filter((x) => (x[c] as string) >= v); return q; }, lt: (c: string, v: string) => { r = r.filter((x) => (x[c] as string) < v); return q; },
          limit: (n: number) => { lim = n; return q; }, range: (a: number, b: number) => { rango = [a, b]; return q; },
          then: (ok: (x: unknown) => unknown) => { let x = r.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))); if (desc) x = x.reverse(); if (rango) x = x.slice(rango[0], rango[1] + 1); return ok({ data: x.slice(0, lim), error: null }); },
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const s = repositorioBitacoraSupabase(sb), m = repositorioBitacoraMongo(col(structuredClone(datos) as never) as never);
    expect(huella(await s.listar(admin, { limite: 3 }))).toBe(huella(await m.listar(admin, { limite: 3 })));
    expect(huella(await s.listar(admin, { tipo: "payment_registered", unidadId: "u1" }))).toBe(huella(await m.listar(admin, { tipo: "payment_registered", unidadId: "u1" })));
    expect(huella(await s.resumenMinutos(admin))).toBe(huella(await m.resumenMinutos(admin)));
    expect(huella(await s.resumenMinutos(admin, { desde: "2026-04-03T00:00:00.000Z" }))).toBe(huella(await m.resumenMinutos(admin, { desde: "2026-04-03T00:00:00.000Z" })));
  });
});
