import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import { col, codigo, transaccional } from "./doble-coleccion";
import { idRecordatorio, repositorioRecordatoriosMongo, type ColeccionesRec, type DocRecordatorio } from "./recordatorios-mongo";
import { repositorioRecordatoriosSupabase } from "./recordatorios-supabase";
import { huella } from "./transformar";
import type { DocCargo } from "./cargos-mongo";
import type { DocBitacora } from "./pagos-mongo";

const admin: Actor = { rol: "admin" };
const UUID = "f0000000-0000-4000-8000-000000000001";
const persona: Ejecutor = { tipo: "usuario", id: UUID };
const dbUser: Ejecutor = { tipo: "usuario", id: "db:postgres" };

function mundo(opts?: { hoy?: () => string; carrera?: boolean; fallaBitacora?: () => boolean }) {
  let dia = "2026-04-25";
  const recordatorios: DocRecordatorio[] = [], bitacora: DocBitacora[] = [];
  const cargos: DocCargo[] = [
    { _id: "c1", contratoId: "k1", unidadId: "u1", propietarioId: "o1", periodo: "2026-04-01", montoCentavos: 1, vence: "2026-04-05", estado: "vencido", recordatoriosEnviados: 0 },
    { _id: "c2", contratoId: "k2", unidadId: "u2", propietarioId: "o2", periodo: "2026-04-01", montoCentavos: 1, vence: "2026-04-05", estado: "vencido", recordatoriosEnviados: 2 },
  ];
  const cols: ColeccionesRec = {
    recordatorios: col(recordatorios as never) as never, cargos: col(cargos as never) as never,
    accionesLog: col(bitacora as never, () => { if (opts?.fallaBitacora?.()) throw new Error("bitácora caída"); }) as never,
  };
  const tx = transaccional([recordatorios as never, cargos as never, bitacora as never], cols);
  let primera = true;
  const repo = repositorioRecordatoriosMongo({
    lectura: cols, hoy: () => dia, ahora: () => `${dia}T15:00:00.000Z`,
    enTransaccion: async (fn) => { if (opts?.carrera && primera) { primera = false; return tx(async () => { throw Object.assign(new Error("E11000"), { code: 11000 }); }); } return tx(fn); },
  });
  return { repo, recordatorios, cargos, bitacora, cols, setDia: (d: string) => { dia = d; } };
}

describe("recordatorios · Mongo", () => {
  it("la primera marca del día suma al contador y deja bitácora; repetirla no hace nada", async () => {
    const w = mundo();
    expect(await w.repo.marcarEnviado(persona, "c1", "atrasado")).toBe(1);
    expect(w.recordatorios[0]).toMatchObject({ _id: "c1:atrasado:2026-04-25", cargoId: "c1", tipo: "atrasado", fecha: "2026-04-25", marcadoEnviadoEn: "2026-04-25T15:00:00.000Z", por: UUID });
    expect(w.cargos[0]).toMatchObject({ recordatoriosEnviados: 1, version: 1 });
    expect(w.bitacora[0]).toMatchObject({ tipo: "reminder_marked_sent", unidadId: "u1", contratoId: "k1", minutos: 1, payload: { cargo_id: "c1", tipo: "atrasado", recordatorios_enviados: 1 } });
    expect(await w.repo.marcarEnviado(persona, "c1", "atrasado")).toBe(1);
    expect(w.recordatorios).toHaveLength(1);
    expect(w.bitacora).toHaveLength(1);
    expect(await w.repo.marcarEnviado(persona, "c1", "vence_hoy")).toBe(2); // otro tipo, mismo día
  });
  it("un actor que no es uuid (p. ej. SQL directo) deja `por` vacío; el mismo tipo en otro día vuelve a sumar", async () => {
    const w = mundo();
    await w.repo.marcarEnviado(dbUser, "c1", "atrasado");
    expect(w.recordatorios[0]!.por).toBeNull();
    w.setDia("2026-04-26");
    expect(await w.repo.marcarEnviado(dbUser, "c1", "atrasado")).toBe(2);
  });
  it("valida el tipo y que el cargo exista", async () => {
    const w = mundo();
    expect(await codigo(w.repo.marcarEnviado(persona, "c1", "otro" as never))).toBe("datos_invalidos");
    expect(await codigo(w.repo.marcarEnviado(persona, "nada", "atrasado"))).toBe("no_encontrado");
    expect(await codigo(w.repo.deshacer(persona, "nada", "atrasado"))).toBe("no_encontrado");
    expect(await codigo(w.repo.marcarEnviado(persona, "c1", "atrasado", -1))).toBe("datos_invalidos");
    expect(w.recordatorios).toHaveLength(0);
  });
  it("deshacer solo quita la marca de HOY y nunca baja de cero", async () => {
    const w = mundo();
    await w.repo.marcarEnviado(persona, "c1", "atrasado");
    expect(await w.repo.deshacer(persona, "c1", "vence_hoy")).toBe(1); // sin marca: no cambia
    expect(w.bitacora).toHaveLength(1);
    expect(await w.repo.deshacer(persona, "c1", "atrasado")).toBe(0);
    expect(w.recordatorios).toHaveLength(0);
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "reminder_unmarked", minutos: 0, payload: { recordatorios_enviados: 0 } });
    await w.repo.marcarEnviado(persona, "c1", "atrasado");
    w.setDia("2026-04-26");
    expect(await w.repo.deshacer(persona, "c1", "atrasado")).toBe(1); // la marca de ayer no se toca
    expect(w.recordatorios).toHaveLength(1);
    w.cargos[0]!.recordatoriosEnviados = 0; // contador desfasado: el piso es cero
    w.setDia("2026-04-25");
    expect(await w.repo.deshacer(persona, "c1", "atrasado")).toBe(0);
  });
  it("es atómico y tolera la carrera entre dos marcas simultáneas", async () => {
    let falla = false;
    const w = mundo({ fallaBitacora: () => falla });
    falla = true;
    expect(await codigo(w.repo.marcarEnviado(persona, "c1", "atrasado"))).toContain("otro:bitácora");
    expect(w.recordatorios).toHaveLength(0);
    expect(w.cargos[0]!.recordatoriosEnviados).toBe(0);
    const c = mundo({ carrera: true });
    expect(await c.repo.marcarEnviado(persona, "c1", "atrasado")).toBe(1);
    expect(c.recordatorios).toHaveLength(1);
  });
  it("marcas del día (solo administrador) y borrado al eliminar el cargo", async () => {
    const w = mundo();
    await w.repo.marcarEnviado(persona, "c2", "vence_hoy");
    await w.repo.marcarEnviado(persona, "c1", "atrasado");
    await w.repo.marcarEnviado(persona, "c1", "aviso_previo");
    expect((await w.repo.marcasDelDia(admin, "2026-04-25")).map((m) => `${m.cargoId}:${m.tipo}`)).toEqual(["c1:atrasado", "c1:aviso_previo", "c2:vence_hoy"]);
    expect(await w.repo.marcasDelDia(admin, "2026-04-24")).toEqual([]);
    expect(await w.repo.marcasDelDia({ rol: "propietario", propietarioId: "o1" }, "2026-04-25")).toEqual([]);
    await w.repo.borrarDeCargo(w.cols, "c1");
    expect(w.recordatorios.map((r) => r._id)).toEqual([idRecordatorio("c2", "vence_hoy", "2026-04-25")]);
  });
});

describe("recordatorios · Supabase", () => {
  it("argumentos de cada RPC y lectura idéntica a Mongo", async () => {
    const w = mundo();
    await w.repo.marcarEnviado(persona, "c1", "atrasado");
    const m = w.recordatorios[0]!;
    const fila = { cargo_id: m.cargoId, tipo: m.tipo, fecha: m.fecha, marcado_enviado_en: m.marcadoEnviadoEn };
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const sb = {
      rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: 3, error: null }; },
      from: () => { const q = { select: () => q, eq: () => q, then: (ok: (x: unknown) => unknown) => ok({ data: [fila], error: null }) }; return q; },
    } as unknown as SupabaseClient;
    const s = repositorioRecordatoriosSupabase(sb);
    expect(await s.marcarEnviado(persona, "c1", "atrasado", 2)).toBe(3);
    expect(await s.deshacer(persona, "c1", "atrasado")).toBe(3);
    expect(llamadas.map((l) => l.n)).toEqual(["register_reminder_sent", "undo_reminder_sent"]);
    expect(llamadas[0]!.a).toEqual({ p_cargo_id: "c1", p_tipo: "atrasado", p_actor_id: UUID, p_minutes: 2 });
    expect(huella(await s.marcasDelDia(admin, "2026-04-25"))).toBe(huella(await w.repo.marcasDelDia(admin, "2026-04-25")));
  });
});
