import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import { col, codigo, transaccional } from "./doble-coleccion";
import { repositorioMensajesMongo, type ColeccionesMsg, type DocMensaje } from "./mensajes-mongo";
import { repositorioMensajesSupabase } from "./mensajes-supabase";
import { huella } from "./transformar";
import type { DocBitacora } from "./pagos-mongo";

const admin: Actor = { rol: "admin" };
const persona: Ejecutor = { tipo: "usuario", id: "u-1" };
const agente: Ejecutor = { tipo: "agente", id: "agent:n8n" };
const sistema: Ejecutor = { tipo: "cron", id: "system:mensajeria" };

function mundo(opts?: { fallaBitacora?: () => boolean; carrera?: boolean }) {
  let reloj = Date.parse("2026-04-25T12:00:00.000Z");
  const mensajes: DocMensaje[] = [], bitacora: DocBitacora[] = [];
  const cargos = [{ _id: "c1", contratoId: "k1", unidadId: "u1", propietarioId: "o1", periodo: "2026-04-01", montoCentavos: 1, vence: "2026-04-05", estado: "vencido", recordatoriosEnviados: 0 }];
  const contratos = [{ _id: "k1", unidadId: "u1", propietarioId: "o1" }];
  const cols: ColeccionesMsg = {
    mensajes: col(mensajes as never) as never, cargos: col(cargos as never) as never, contratos: col(contratos as never) as never,
    accionesLog: col(bitacora as never, () => { if (opts?.fallaBitacora?.()) throw new Error("bitácora caída"); }) as never,
  };
  const tx = transaccional([mensajes as never, bitacora as never], cols);
  let primera = true;
  const repo = repositorioMensajesMongo({
    lectura: cols, ahora: () => new Date(reloj).toISOString(),
    // Simula perder la carrera de inserción con la misma dedupeKey: la 1.ª transacción aborta con 11000.
    enTransaccion: async (fn) => {
      if (opts?.carrera && primera) { primera = false; return tx(async () => { throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 }); }); }
      return tx(fn);
    },
  });
  return { repo, mensajes, bitacora, avanzar: (min: number) => { reloj += min * 60_000; } };
}
const base = { destinatario: "81 1234 5678", plantilla: "cobro_atrasado", cuerpo: "Hola, tu renta está vencida." };

describe("mensajes · encolar (queue_message)", () => {
  it("normaliza el teléfono a wa.me, crea BORRADOR y resuelve contrato/unidad desde el cargo", async () => {
    const w = mundo();
    const id = await w.repo.encolar(agente, { ...base, cargoId: "c1", destinatarioNombre: "  Ana  ", variables: { dias: 3 } });
    expect(w.mensajes[0]).toMatchObject({
      _id: id, destinatario: "528112345678", destinatarioNombre: "Ana", estado: "borrador", creadoPor: "agent", creadoPorId: "agent:n8n", contratoId: "k1", cargoId: "c1",
      variables: { dias: 3 }, intentos: 0, aprobadoPor: null,
    });
    expect(w.bitacora[0]).toMatchObject({ tipo: "message_queued", actorTipo: "agente", contratoId: "k1", unidadId: "u1", minutos: 1 });
    await w.repo.encolar(persona, { ...base, destinatario: "+52 1 81 1234 5678" });
    expect(w.mensajes[1]).toMatchObject({ destinatario: "528112345678", creadoPor: "human" });
  });
  it("valida teléfono, plantilla, cuerpo, variables, cargo y contrato", async () => {
    const w = mundo();
    expect(await codigo(w.repo.encolar(persona, { ...base, destinatario: "123" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.encolar(persona, { ...base, plantilla: "Mala Plantilla" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.encolar(persona, { ...base, cuerpo: "  " }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.encolar(persona, { ...base, cuerpo: "x".repeat(4001) }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.encolar(persona, { ...base, variables: [] as never }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.encolar(persona, { ...base, cargoId: "nada" }))).toBe("no_encontrado");
    expect(await codigo(w.repo.encolar(persona, { ...base, contratoId: "nada" }))).toBe("no_encontrado");
    expect(w.mensajes).toHaveLength(0);
  });
  it("es idempotente por dedupeKey, también si pierde la carrera de inserción", async () => {
    const w = mundo();
    const a = await w.repo.encolar(agente, { ...base, dedupeKey: "cargo:c1:atrasado:2026-04-25" });
    const b = await w.repo.encolar(agente, { ...base, dedupeKey: "cargo:c1:atrasado:2026-04-25" });
    expect(b).toBe(a);
    expect(w.mensajes).toHaveLength(1);
    expect(w.bitacora).toHaveLength(1);
    const c = mundo({ carrera: true });
    expect(await codigo(c.repo.encolar(agente, { ...base, dedupeKey: "k" }))).toBe("ok"); // reintenta una vez
    expect(c.mensajes).toHaveLength(1);
  });
});

describe("mensajes · decisiones de personas", () => {
  it("solo una persona aprueba, descarta, reintenta o marca envío manual", async () => {
    const w = mundo();
    const id = await w.repo.encolar(persona, base);
    for (const op of [() => w.repo.aprobar(agente, [id]), () => w.repo.descartar(agente, id), () => w.repo.reintentar(sistema, id), () => w.repo.marcarEnviadoManual(agente, id)]) {
      expect(await codigo(op())).toBe("solo_humano");
    }
    expect(w.mensajes[0]!.estado).toBe("borrador");
  });
  it("aprobar: 1–200 ids, solo los borradores, y registra quién aprobó", async () => {
    const w = mundo();
    const a = await w.repo.encolar(agente, base), b = await w.repo.encolar(agente, base);
    expect(await codigo(w.repo.aprobar(persona, []))).toBe("datos_invalidos");
    expect(await codigo(w.repo.aprobar(persona, Array(201).fill("x")))).toBe("datos_invalidos");
    expect(await w.repo.aprobar(persona, [a, a, "nada"])).toBe(1);
    expect(w.mensajes[0]).toMatchObject({ estado: "aprobado", aprobadoPor: "u-1", aprobadoEn: "2026-04-25T12:00:00.000Z" });
    expect(await w.repo.aprobar(persona, [a, b])).toBe(1); // a ya no es borrador
    expect(w.bitacora.filter((x) => x.tipo === "message_approved")).toHaveLength(2);
    expect(w.bitacora.at(-1)).toMatchObject({ minutos: 0.5, aprobadoPor: "u-1" });
  });
  it("descartar, reintentar y envío manual respetan los estados", async () => {
    const w = mundo();
    const id = await w.repo.encolar(persona, base);
    expect(await codigo(w.repo.reintentar(persona, id))).toBe("datos_invalidos"); // solo fallidos
    await w.repo.descartar(persona, id, "  Ya pagó  ");
    expect(w.mensajes[0]).toMatchObject({ estado: "descartado", motivoDescarte: "Ya pagó" });
    expect(await codigo(w.repo.descartar(persona, id))).toBe("datos_invalidos");
    expect(await codigo(w.repo.marcarEnviadoManual(persona, id))).toBe("datos_invalidos");
    expect(await codigo(w.repo.descartar(persona, "nada"))).toBe("no_encontrado");
    const m = await w.repo.encolar(persona, base);
    await w.repo.marcarEnviadoManual(persona, m);
    expect(w.mensajes[1]).toMatchObject({ estado: "enviado", proveedor: "manual", aprobadoPor: "u-1", enviadoEn: "2026-04-25T12:00:00.000Z" });
  });
});

describe("mensajes · envío (solo servidor)", () => {
  async function aprobado(w: ReturnType<typeof mundo>) { const id = await w.repo.encolar(agente, base); await w.repo.aprobar(persona, [id]); return id; }
  it("reserva sin doble envío; vuelve a poder reservarse tras 10 minutos", async () => {
    const w = mundo();
    const id = await aprobado(w);
    expect(await w.repo.comenzarEnvio(id)).toMatchObject({ id, destinatario: "528112345678", cuerpo: base.cuerpo, plantilla: "cobro_atrasado" });
    expect(w.mensajes[0]!.intentos).toBe(1);
    expect(await w.repo.comenzarEnvio(id)).toBeNull();
    w.avanzar(11);
    expect(await w.repo.comenzarEnvio(id)).not.toBeNull();
    expect(w.mensajes[0]!.intentos).toBe(2);
    expect(await w.repo.comenzarEnvio("nada")).toBeNull();
    const borrador = await w.repo.encolar(agente, base);
    expect(await w.repo.comenzarEnvio(borrador)).toBeNull(); // un agente jamás envía sin aprobación humana
  });
  it("marcar enviado / fallido, y reintento tras fallo", async () => {
    const w = mundo();
    const id = await aprobado(w);
    await w.repo.comenzarEnvio(id);
    await w.repo.marcarFallido(sistema, id, "  Sin saldo  ");
    expect(w.mensajes[0]).toMatchObject({ estado: "fallido", error: "Sin saldo", envioIniciadoEn: null });
    expect(await codigo(w.repo.marcarEnviado(sistema, id, "dry-run"))).toBe("datos_invalidos"); // ya no está pendiente
    await w.repo.reintentar(persona, id);
    expect(w.mensajes[0]).toMatchObject({ estado: "aprobado", error: null });
    await w.repo.comenzarEnvio(id);
    await w.repo.marcarEnviado(sistema, id, "whatsapp_cloud", "wamid.1");
    expect(w.mensajes[0]).toMatchObject({ estado: "enviado", proveedor: "whatsapp_cloud", proveedorMsgId: "wamid.1", aprobadoPor: "u-1" });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "message_sent", actorTipo: "cron", aprobadoPor: "u-1", minutos: 0 });
  });
  it("es atómico: si falla la bitácora el mensaje no cambia de estado", async () => {
    let falla = false;
    const w = mundo({ fallaBitacora: () => falla });
    const id = await aprobado(w);
    await w.repo.comenzarEnvio(id);
    falla = true;
    expect(await codigo(w.repo.marcarEnviado(sistema, id, "dry-run"))).toContain("otro:bitácora");
    expect(w.mensajes[0]!.estado).toBe("aprobado");
  });
});

describe("mensajes · lectura y Supabase", () => {
  it("solo un administrador lee mensajes", async () => {
    const w = mundo();
    await w.repo.encolar(agente, base);
    expect(await w.repo.listar({ rol: "propietario", propietarioId: "o1" })).toEqual([]);
    expect(await w.repo.obtener({ rol: "propietario", propietarioId: "o1" }, w.mensajes[0]!._id)).toBeNull();
    expect(await w.repo.listar(admin, { estado: "borrador" })).toHaveLength(1);
    expect(await w.repo.listar(admin, { estado: "enviado" })).toHaveLength(0);
  });
  it("argumentos de cada RPC y lectura idéntica a Mongo", async () => {
    const w = mundo();
    await w.repo.encolar(agente, { ...base, cargoId: "c1", destinatarioNombre: "Ana", dedupeKey: "k" });
    const m = w.mensajes[0]!;
    const fila = {
      id: m._id, canal: m.canal, destinatario: m.destinatario, destinatario_nombre: m.destinatarioNombre, plantilla: m.plantilla, variables: m.variables, cuerpo: m.cuerpo, estado: m.estado,
      creado_por: m.creadoPor, creado_por_id: m.creadoPorId, aprobado_por: null, aprobado_at: null, enviado_at: null, contract_id: m.contratoId, cargo_id: m.cargoId, dedupe_key: m.dedupeKey,
      proveedor: null, proveedor_msg_id: null, error: null, intentos: 0, motivo_descarte: null, created_at: m.creadoEn,
    };
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const sb = {
      rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: n === "begin_message_send" ? { id: "m", canal: "whatsapp", destinatario: "52", plantilla: "p", variables: {}, cuerpo: "c", cargo_id: null, contract_id: null } : n === "approve_messages" ? 2 : "id", error: null }; },
      from: () => { const q = { select: () => q, order: () => q, eq: () => q, maybeSingle: async () => ({ data: fila, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: [fila], error: null }) }; return q; },
    } as unknown as SupabaseClient;
    const s = repositorioMensajesSupabase(sb);
    await s.encolar(agente, { ...base, cargoId: "c1", dedupeKey: "k" });
    expect(await s.aprobar(persona, ["a", "b"])).toBe(2);
    await s.descartar(persona, "m", "x"); await s.reintentar(persona, "m"); await s.marcarEnviadoManual(persona, "m");
    expect(await s.comenzarEnvio("m")).toMatchObject({ id: "m", cuerpo: "c", cargoId: null });
    await s.marcarEnviado(sistema, "m", "dry-run", "id1"); await s.marcarFallido(sistema, "m", "boom");
    expect(llamadas.map((l) => l.n)).toEqual(["queue_message", "approve_messages", "discard_message", "retry_message", "mark_message_sent_manually", "begin_message_send", "mark_message_sent", "mark_message_failed"]);
    expect(llamadas[0]!.a).toMatchObject({ p_destinatario: base.destinatario, p_cargo_id: "c1", p_dedupe_key: "k", p_actor_id: "agent:n8n", p_variables: {} });
    expect(llamadas[1]!.a).toMatchObject({ p_ids: ["a", "b"], p_actor_id: "u-1" });
    expect(llamadas[6]!.a).toMatchObject({ p_proveedor: "dry-run", p_proveedor_msg_id: "id1" });
    expect(huella(await s.listar(admin))).toBe(huella(await w.repo.listar(admin)));
    expect(huella(await s.obtener(admin, m._id))).toBe(huella(await w.repo.obtener(admin, m._id)));
  });
});
