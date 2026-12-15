import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import type { ColeccionEscritura } from "./cluster-mongo";
import { docDeContratoFila, type DocContrato, type FilaContrato } from "./cluster-transformar";
import type { DocCargo } from "./cargos-mongo";
import type { Ejecutor } from "./cargos-tipos";
import { pagadoPorCargoMongo, repositorioPagosMongo, type ColeccionesPagos, type DocBitacora, type DocEvento, type DocPago, type DocPendiente } from "./pagos-mongo";
import { repositorioPagosSupabase } from "./pagos-supabase";
import { errorDeFuncion } from "./cargos-supabase";
import { conSesion, enTransaccionMongo, type CollectionDriver, type SesionLike } from "./transaccion-mongo";
import { huella } from "./transformar";

type Doc = Record<string, unknown> & { _id: string };
const valor = (d: Doc, k: string) => k.split(".").reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], d);
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    const x = valor(d, k);
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(x);
    return x === v;
  });
function col<T extends Doc>(docs: T[], gancho?: () => void): ColeccionEscritura<T> {
  return {
    find: (f) => ({ toArray: async () => docs.filter((d) => coincide(d, f)).map((d) => structuredClone(d)) }),
    findOne: async (f) => { const d = docs.find((x) => coincide(x, f)); return d ? structuredClone(d) : null; },
    insertOne: async (d) => { gancho?.(); docs.push(structuredClone(d)); },
    replaceOne: async (f, d) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs[i] = structuredClone(d); },
    deleteOne: async (f) => { const i = docs.findIndex((x) => coincide(x, f)); if (i >= 0) docs.splice(i, 1); },
  };
}

const K = (id: string, unidad: string, clabe: string | null, estado: FilaContrato["estado"] = "activo"): FilaContrato => ({
  id, unidad_id: unidad, inquilino_id: "i1", renta_mensual: 10000, deposito: 0, dia_pago: 5, fecha_inicio: "2026-01-01", fecha_fin: "2026-12-31",
  archivo_pdf: null, estado, tiene_garantia: false, garantia_pct: null, garantia_tope_meses: null, proveedor_garantia: null, poliza_numero: null,
  poliza_vigencia: null, clabe_referencia: clabe, clabe_proveedor: clabe ? "mock" : null,
});
const CL1 = "012345678901234567", CL3 = "112345678901234567";
const cargo = (id: string, contrato: string, unidad: string, prop: string, periodo: string, vence: string, estado: DocCargo["estado"], monto = 1000000): DocCargo =>
  ({ _id: id, contratoId: contrato, unidadId: unidad, propietarioId: prop, periodo, montoCentavos: monto, vence, estado, recordatoriosEnviados: 0 });

function mundo(opts?: { hoy?: string; fallaBitacora?: () => boolean; carreraEvento?: boolean }) {
  const m = {
    pagos: [] as DocPago[], pendientes: [] as DocPendiente[], eventos: [] as DocEvento[], bitacora: [] as DocBitacora[],
    cargos: [
      cargo("c1", "k1", "u1", "o1", "2026-03-01", "2026-03-05", "vencido"),
      cargo("c2", "k1", "u1", "o1", "2026-04-01", "2026-04-05", "pendiente"),
      cargo("c3", "k2", "u2", "o2", "2026-04-01", "2026-04-05", "pendiente"),
    ] as DocCargo[],
    contratos: [docDeContratoFila(K("k1", "u1", CL1), "o1"), docDeContratoFila(K("k2", "u2", null), "o2"), docDeContratoFila(K("k3", "u3", CL3, "terminado"), "o1")] as DocContrato[],
  };
  let primera = true;
  const externos: DocEvento[] = []; // eventos que "otra transacción" ya confirmó: un rollback propio no los borra
  const eventos = col(m.eventos as never, opts?.carreraEvento ? () => {
    if (primera) { primera = false; const ev: DocEvento = { _id: "REF-CARRERA", clabe: CL1, montoCentavos: 1, resultado: { resultado: "conciliado", pagos: ["x"], aplicado: 0.01 }, payload: {}, creadoEn: "t" }; externos.push(ev); m.eventos.push(ev); throw { code: 11000 }; }
  } : undefined) as ColeccionEscritura<DocEvento>;
  const cols: ColeccionesPagos = {
    pagos: col(m.pagos as never) as never, pendientes: col(m.pendientes as never) as never, eventos,
    cargos: col(m.cargos as never) as never, contratos: col(m.contratos as never) as never,
    accionesLog: col(m.bitacora as never, () => { if (opts?.fallaBitacora?.()) throw new Error("bitácora caída"); }) as never,
  };
  const guardar = () => structuredClone({ p: m.pagos, n: m.pendientes, e: m.eventos, b: m.bitacora, c: m.cargos });
  const repo = repositorioPagosMongo({
    lectura: cols, diasGracia: async () => 3, hoy: () => opts?.hoy ?? "2026-04-02", ahora: () => "2026-04-02T12:00:00Z",
    enTransaccion: async (fn) => {
      const snap = guardar();
      try { return await fn(cols); } catch (e) {
        m.pagos.splice(0, m.pagos.length, ...snap.p); m.pendientes.splice(0, m.pendientes.length, ...snap.n); m.eventos.splice(0, m.eventos.length, ...snap.e);
        m.bitacora.splice(0, m.bitacora.length, ...snap.b); m.cargos.splice(0, m.cargos.length, ...snap.c);
        m.eventos.push(...structuredClone(externos));
        throw e;
      }
    },
  });
  return { ...m, repo };
}
const admin: Actor = { rol: "admin" };
const persona: Ejecutor = { tipo: "usuario", id: "00000000-0000-0000-0000-0000000000aa" };
const agente: Ejecutor = { tipo: "agente", id: "n8n" };
const hook: Ejecutor = { tipo: "webhook", id: null };
const codigo = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : `otro:${(e as Error).message}`; } };
const pago = (cargoId: string, monto: number, fecha = "2026-04-01") => ({ cargoId, monto, fecha, metodo: "efectivo" as const });

describe("pagos · registrar y eliminar (register_payment / delete_payment)", () => {
  it("registra, recalcula el estado del cargo y deja bitácora con 3 min", async () => {
    const w = mundo();
    await w.repo.registrar(persona, pago("c2", 4000));
    expect(w.cargos.find((c) => c._id === "c2")).toMatchObject({ estado: "parcial", version: 1 });
    await w.repo.registrar(persona, pago("c2", 6000));
    expect(w.cargos.find((c) => c._id === "c2")).toMatchObject({ estado: "pagado", version: 2 });
    expect(w.bitacora[0]).toMatchObject({ tipo: "payment_registered", minutos: 3, unidadId: "u1", contratoId: "k1", actorTipo: "usuario", payload: { monto: 4000, metodo: "efectivo" } });
  });
  it("un cargo vencido con pago parcial sigue vencido (orden de la regla)", async () => {
    const w = mundo();
    await w.repo.registrar(persona, pago("c1", 100));
    expect(w.cargos[0]!.estado).toBe("vencido");
  });
  it("valida como las funciones SQL y los triggers", async () => {
    const w = mundo();
    expect(await codigo(w.repo.registrar(persona, pago("nada", 5)))).toBe("no_encontrado");
    expect(await codigo(w.repo.registrar(persona, pago("c2", 0)))).toBe("datos_invalidos");
    expect(await codigo(w.repo.registrar(persona, pago("c2", 5, "2026-04-03")))).toBe("datos_invalidos");
    expect(await codigo(w.repo.registrar(persona, { ...pago("c2", 5), metodo: undefined as never }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.registrar(persona, pago("c2", 10000.01)))).toBe("excede_saldo");
    expect(w.pagos.length).toBe(0);
  });
  it("es atómico: si falla la bitácora no queda pago ni cambio de estado", async () => {
    let falla = true;
    const w = mundo({ fallaBitacora: () => falla });
    expect(await codigo(w.repo.registrar(persona, pago("c2", 4000)))).toContain("otro:bitácora");
    expect(w.pagos.length).toBe(0);
    expect(w.cargos.find((c) => c._id === "c2")).toMatchObject({ estado: "pendiente" });
    falla = false;
    await w.repo.registrar(persona, pago("c2", 4000));
    expect(w.pagos.length).toBe(1);
  });
  it("eliminar restaura el estado; un pago de liquidación pagada está congelado", async () => {
    const w = mundo();
    const id = await w.repo.registrar(persona, pago("c2", 10000));
    expect(w.cargos[1]!.estado).toBe("pagado");
    await w.repo.eliminar(persona, id);
    expect(w.cargos[1]!.estado).toBe("pendiente");
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "payment_deleted", minutos: 2 });
    const id2 = await w.repo.registrar(persona, pago("c2", 100));
    w.pagos.find((p) => p._id === id2)!.liquidacionId = "liq1";
    expect(await codigo(w.repo.eliminar(persona, id2))).toBe("congelado");
    expect(await codigo(w.repo.eliminar(persona, "nada"))).toBe("no_encontrado");
  });
});

describe("pagos · depósito sobre un cargo (mark_charge_paid)", () => {
  it("parcial, conciliado y excedente; el excedente queda pendiente", async () => {
    const w = mundo();
    expect(await w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 4000, referencia: "R1" })).toMatchObject({ resultado: "parcial", aplicado: 4000, saldoRestante: 6000 });
    const r = await w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 7000, referencia: "R2" });
    expect(r).toMatchObject({ resultado: "excedente", aplicado: 6000, excedente: 1000, saldoRestante: 0 });
    expect(w.pendientes).toHaveLength(1);
    expect(w.pendientes[0]).toMatchObject({ tipo: "excedente", montoCentavos: 100000, clabe: CL1, estado: "pendiente", cargoId: null });
    expect(w.cargos[1]!.estado).toBe("pagado");
  });
  it("es idempotente por (cargo, referencia)", async () => {
    const w = mundo();
    await w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 4000, referencia: "R1" });
    const r = await w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 4000, referencia: "R1" });
    expect(r.duplicado).toBe(true);
    expect(w.pagos).toHaveLength(1);
  });
  it("valida referencia, monto y fecha", async () => {
    const w = mundo();
    expect(await codigo(w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 5, referencia: " " }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: -1, referencia: "R" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.marcarCargoPagado(agente, { cargoId: "c2", monto: 5, referencia: "R", fecha: "2030-01-01" }))).toBe("datos_invalidos");
  });
});

describe("pagos · webhook por CLABE (receive_payment_webhook)", () => {
  it("aplica FIFO: primero el cargo más antiguo, luego el siguiente", async () => {
    const w = mundo();
    const r = await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 15000, referencia: "W1" });
    expect(r).toMatchObject({ resultado: "parcial", aplicado: 15000, excedente: 0, pendienteId: null });
    expect(r.pagos).toHaveLength(2);
    expect(w.cargos.map((c) => c.estado)).toEqual(["pagado", "parcial", "pendiente"]);
    expect(w.pagos.map((p) => [p.cargoId, p.montoCentavos, p.origen, p.referencia])).toEqual([["c1", 1000000, "webhook", "W1"], ["c2", 500000, "webhook", "W1"]]);
  });
  it("conciliado exacto y excedente cuando sobra", async () => {
    const w = mundo();
    expect((await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 20000, referencia: "W2" })).resultado).toBe("conciliado");
    const r = await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 500, referencia: "W3" });
    expect(r).toMatchObject({ resultado: "excedente", aplicado: 0, excedente: 500 });
    expect(w.pendientes.at(-1)).toMatchObject({ tipo: "excedente", nota: "El contrato no tiene cargos con saldo", montoCentavos: 50000 });
  });
  it("sin contrato activo con esa CLABE → sin_match", async () => {
    const w = mundo();
    for (const clabe of ["999999999999999999", CL3 /* contrato terminado */]) {
      const r = await w.repo.recibirWebhook(hook, { clabe, monto: 100, referencia: `S-${clabe}` });
      expect(r).toMatchObject({ resultado: "sin_match", excedente: 100 });
    }
    expect(w.pendientes.map((x) => x.tipo)).toEqual(["sin_match", "sin_match"]);
    expect(w.pagos).toHaveLength(0);
  });
  it("es idempotente por referencia: misma respuesta, sin duplicar pagos ni pendientes", async () => {
    const w = mundo();
    const a = await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 12000, referencia: "DUP" });
    const antes = [w.pagos.length, w.pendientes.length, w.bitacora.length];
    const b = await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 12000, referencia: "DUP" });
    expect(b).toMatchObject({ resultado: a.resultado, aplicado: a.aplicado, duplicado: true });
    expect([w.pagos.length, w.pendientes.length, w.bitacora.length]).toEqual(antes);
  });
  it("una carrera entre dos entregas (índice único) se resuelve devolviendo el resultado existente", async () => {
    const w = mundo({ carreraEvento: true });
    const r = await w.repo.recibirWebhook(hook, { clabe: CL1, monto: 0.01, referencia: "REF-CARRERA" });
    expect(r).toMatchObject({ resultado: "conciliado", duplicado: true });
    expect(w.pagos).toHaveLength(0);
  });
  it("valida entrada y no deja rastro si falla a mitad", async () => {
    const w = mundo();
    expect(await codigo(w.repo.recibirWebhook(hook, { clabe: "123", monto: 5, referencia: "X" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.recibirWebhook(hook, { clabe: CL1, monto: 0, referencia: "X" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.recibirWebhook(hook, { clabe: CL1, monto: 5, referencia: "" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.recibirWebhook(hook, { clabe: CL1, monto: 5, referencia: "X", payload: [] as never }))).toBe("datos_invalidos");
    expect(w.eventos).toHaveLength(0);
    const f = mundo({ fallaBitacora: () => true });
    expect(await codigo(f.repo.recibirWebhook(hook, { clabe: CL1, monto: 5000, referencia: "Y" }))).toContain("otro:");
    expect(f.eventos).toHaveLength(0);
    expect(f.pagos).toHaveLength(0);
  });
});

describe("pagos · comprobantes y conciliación manual (solo personas deciden)", () => {
  const comprobante = (w: ReturnType<typeof mundo>, monto = 4000) => w.repo.enviarComprobante(persona, { ...pago("c2", monto), comprobantePath: "u1/pagos/x.pdf", nota: " depósito " });
  it("enviar valida saldo, comprobante y fecha", async () => {
    const w = mundo();
    const id = await comprobante(w);
    expect(w.pendientes[0]).toMatchObject({ _id: id, tipo: "comprobante", estado: "pendiente", cargoId: "c2", nota: "depósito", clabe: CL1 });
    expect(await codigo(comprobante(w, 10000.01))).toBe("excede_saldo");
    expect(await codigo(w.repo.enviarComprobante(persona, { ...pago("c2", 5), comprobantePath: " " }))).toBe("datos_invalidos");
  });
  it("confirmar crea el pago con origen comprobante; solo una persona; una sola vez", async () => {
    const w = mundo();
    const id = await comprobante(w);
    expect(await codigo(w.repo.confirmarComprobante(agente, id))).toBe("solo_humano");
    const pagoId = await w.repo.confirmarComprobante(persona, id);
    expect(w.pagos[0]).toMatchObject({ _id: pagoId, origen: "comprobante", montoCentavos: 400000, comprobantePath: "u1/pagos/x.pdf" });
    expect(w.pendientes[0]).toMatchObject({ estado: "confirmado", pagoId, resueltoPor: persona.id });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "payment_proof_confirmed", aprobadoPor: persona.id });
    expect(await codigo(w.repo.confirmarComprobante(persona, id))).toBe("ya_resuelto");
  });
  it("confirmar sin saldo suficiente revierte todo", async () => {
    const w = mundo();
    const id = await comprobante(w, 4000);
    await w.repo.registrar(persona, pago("c2", 8000)); // el saldo baja a 2000 antes de confirmar
    const antes = [w.pagos.length, w.bitacora.length];
    expect(await codigo(w.repo.confirmarComprobante(persona, id))).toBe("datos_invalidos");
    expect([w.pagos.length, w.bitacora.length]).toEqual(antes);
    expect(w.pendientes[0]!.estado).toBe("pendiente");
  });
  it("rechazar exige motivo y persona", async () => {
    const w = mundo();
    const id = await comprobante(w);
    expect(await codigo(w.repo.rechazarComprobante(persona, id, " "))).toBe("datos_invalidos");
    expect(await codigo(w.repo.rechazarComprobante(hook, id, "no coincide"))).toBe("solo_humano");
    await w.repo.rechazarComprobante(persona, id, "no coincide");
    expect(w.pendientes[0]).toMatchObject({ estado: "rechazado", motivo: "no coincide" });
    expect(w.pagos).toHaveLength(0);
  });
  it("asignar un pendiente: total, o parcial dejando el resto por conciliar", async () => {
    const w = mundo();
    await w.repo.recibirWebhook(hook, { clabe: "999999999999999999", monto: 4000, referencia: "S1" });
    const id = w.pendientes[0]!._id;
    expect(await codigo(w.repo.asignarPendiente(agente, id, "c3"))).toBe("solo_humano");
    expect(await w.repo.asignarPendiente(persona, id, "c3")).toMatchObject({ aplicado: 4000, resto: 0 });
    expect(w.pendientes[0]).toMatchObject({ estado: "asignado", cargoId: "c3", contratoId: "k2" });
    expect(w.pagos[0]).toMatchObject({ origen: "conciliacion", propietarioId: "o2" });

    await w.repo.recibirWebhook(hook, { clabe: "999999999999999999", monto: 12000, referencia: "S2" });
    const id2 = w.pendientes[1]!._id;
    expect(await w.repo.asignarPendiente(persona, id2, "c3")).toMatchObject({ aplicado: 6000, resto: 6000 });
    expect(w.pendientes[1]).toMatchObject({ estado: "pendiente", tipo: "excedente", montoCentavos: 600000 });
    expect(await codigo(w.repo.asignarPendiente(persona, id2, "c3"))).toBe("datos_invalidos"); // c3 ya sin saldo
  });
  it("descartar exige motivo y persona; un comprobante no se descarta por esta vía", async () => {
    const w = mundo();
    await w.repo.recibirWebhook(hook, { clabe: "999999999999999999", monto: 100, referencia: "S9" });
    const id = w.pendientes[0]!._id;
    expect(await codigo(w.repo.descartarPendiente(persona, id, ""))).toBe("datos_invalidos");
    await w.repo.descartarPendiente(persona, id, "devuelto al ordenante");
    expect(w.pendientes[0]).toMatchObject({ estado: "descartado", motivo: "devuelto al ordenante" });
    expect(await codigo(w.repo.descartarPendiente(persona, id, "otra vez"))).toBe("ya_resuelto");
    const comp = await comprobante(w);
    expect(await codigo(w.repo.descartarPendiente(persona, comp, "x"))).toBe("no_encontrado");
  });
});

describe("pagos · cierra el puerto de cargos", () => {
  it("pagadoPorCargoMongo suma por cargo y omite los cargos sin pagos (has = tiene pagos)", async () => {
    const w = mundo();
    await w.repo.registrar(persona, pago("c2", 4000));
    await w.repo.registrar(persona, pago("c2", 1000.5));
    await w.repo.registrar(persona, pago("c3", 10));
    const m = await pagadoPorCargoMongo(col(w.pagos as never) as never)(["c1", "c2", "c3"]);
    expect([...m.entries()]).toEqual([["c2", 500050], ["c3", 1000]]);
    expect(m.has("c1")).toBe(false);
  });
});

describe("pagos · lectura y aislamiento", () => {
  it("cada propietario ve solo sus pagos; los pendientes solo los ve admin", async () => {
    const w = mundo();
    await w.repo.registrar(persona, pago("c2", 100));
    await w.repo.registrar(persona, pago("c3", 200, "2026-04-02"));
    await w.repo.recibirWebhook(hook, { clabe: "999999999999999999", monto: 1, referencia: "Z" });
    expect((await w.repo.listar({ rol: "propietario", propietarioId: "o1" })).map((p) => p.cargoId)).toEqual(["c2"]);
    expect((await w.repo.listar({ rol: "propietario", propietarioId: "o2" })).map((p) => p.cargoId)).toEqual(["c3"]);
    expect(await w.repo.listar({ rol: "propietario", propietarioId: "" })).toEqual([]);
    expect((await w.repo.listar(admin, { cargoId: "c3" })).length).toBe(1);
    expect(await w.repo.listarPendientes({ rol: "propietario", propietarioId: "o1" })).toEqual([]);
    expect((await w.repo.listarPendientes(admin, { estado: "pendiente" })).length).toBe(1);
    const p = (await w.repo.listar(admin))[0]!;
    expect(await w.repo.obtener({ rol: "propietario", propietarioId: p.propietarioId === "o1" ? "o2" : "o1" }, p.id)).toBeNull();
  });
});

describe("transacción de Atlas (adaptador)", () => {
  function driverFalso() {
    const llamadas: { op: string; sesion: unknown }[] = [];
    const cola: CollectionDriver = {
      find: (_f, o) => ({ toArray: async () => { llamadas.push({ op: "find", sesion: o?.session }); return []; } }),
      findOne: async (_f, o) => { llamadas.push({ op: "findOne", sesion: o?.session }); return null; },
      insertOne: async (_d, o) => { llamadas.push({ op: "insertOne", sesion: o?.session }); },
      replaceOne: async (_f, _d, o) => { llamadas.push({ op: "replaceOne", sesion: o?.session }); },
      deleteOne: async (_f, o) => { llamadas.push({ op: "deleteOne", sesion: o?.session }); },
    };
    const estado = { terminada: false, intentos: 0 };
    const sesion: SesionLike = {
      withTransaction: async (fn) => { estado.intentos++; return fn(); },
      endSession: async () => { estado.terminada = true; },
    };
    return { llamadas, estado, sesion, db: { collection: () => cola }, cliente: { startSession: () => sesion } };
  }
  it("todas las colecciones comparten la misma sesión y se cierra al terminar", async () => {
    const d = driverFalso();
    await enTransaccionMongo(d.cliente, d.db)(async (c) => {
      await c.pagos.insertOne({} as never); await c.cargos.replaceOne({}, {} as never); await c.accionesLog.insertOne({} as never); await c.eventos.findOne({});
    });
    expect(d.llamadas.length).toBe(4);
    expect(d.llamadas.every((x) => x.sesion === d.sesion)).toBe(true);
    expect(d.estado.terminada).toBe(true);
  });
  it("cierra la sesión aunque falle y propaga el error; las lecturas sueltas no llevan sesión", async () => {
    const d = driverFalso();
    await expect(enTransaccionMongo(d.cliente, d.db)(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(d.estado.terminada).toBe(true);
    await conSesion<Doc>(d.db.collection(), undefined).findOne({});
    expect(d.llamadas.at(-1)!.sesion).toBeUndefined();
  });
});

describe("pagos · Supabase: mapeo de RPC y errores", () => {
  it("llama cada función con los parámetros correctos", async () => {
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const sb = { rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: n === "receive_payment_webhook" ? { resultado: "conciliado", pagos: ["p1"], aplicado: 5, excedente: 0, pendiente_id: null } : n === "assign_pending_payment" ? { pago_id: "p", aplicado: 3, resto: 1 } : "uuid-1", error: null }; } } as unknown as SupabaseClient;
    const r = repositorioPagosSupabase(sb);
    await r.registrar(persona, pago("c2", 5), 4);
    await r.eliminar(persona, "p1");
    expect(await r.recibirWebhook(hook, { clabe: CL1, monto: 5, referencia: "W" })).toEqual({ resultado: "conciliado", pagos: ["p1"], aplicado: 5, excedente: 0, pendienteId: null });
    expect(await r.asignarPendiente(persona, "x", "c2")).toEqual({ pagoId: "p", aplicado: 3, resto: 1 });
    await r.confirmarComprobante(persona, "x"); await r.rechazarComprobante(persona, "x", "m"); await r.descartarPendiente(persona, "x", "m");
    expect(llamadas.map((l) => l.n)).toEqual(["register_payment", "delete_payment", "receive_payment_webhook", "assign_pending_payment", "confirm_payment_proof", "reject_payment_proof", "discard_pending_payment"]);
    expect(llamadas[0]!.a).toMatchObject({ p_cargo_id: "c2", p_monto: 5, p_metodo: "efectivo", p_actor_id: persona.id, p_minutes: 4 });
    expect(llamadas[2]!.a).toMatchObject({ p_clabe: CL1, p_referencia: "W", p_metodo: "spei", p_payload: {} });
  });
  it("traduce errores a los mismos códigos", () => {
    const c = (m: string, code = "P0001") => { const e = errorDeFuncion({ code, message: m }); return e instanceof ErrorNegocio ? e.codigo : "otro"; };
    expect(c("El pago excede el saldo del cargo (saldo disponible: 100.00)", "23514")).toBe("excede_saldo");
    expect(c("El comprobante excede el saldo del cargo (saldo: 5)")).toBe("excede_saldo");
    expect(c("El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar", "23514")).toBe("congelado");
    expect(c("Solo una persona puede confirmar un comprobante", "42501")).toBe("solo_humano");
    expect(c("Este comprobante ya fue resuelto")).toBe("ya_resuelto");
    expect(c("Este cargo tiene comprobantes registrados y no se puede eliminar.")).toBe("dependientes");
  });
  it("listar devuelve lo mismo que Mongo", async () => {
    const w = mundo();
    await w.repo.registrar(persona, pago("c2", 4000, "2026-04-01"));
    await w.repo.registrar(persona, pago("c3", 100.5, "2026-04-02"));
    const filas = w.pagos.map((p) => ({
      id: p._id, cargo_id: p.cargoId, monto: p.montoCentavos / 100, fecha: p.fecha, metodo: p.metodo, comprobante_path: p.comprobantePath, liquidacion_id: p.liquidacionId, referencia: p.referencia, origen: p.origen,
      cargos: { contrato_id: p.contratoId, contratos: { unidad_id: p.unidadId, unidades: { propiedades: { propietario_id: p.propietarioId } } } },
    }));
    const sb = { from: () => { let r = [...filas] as Record<string, unknown>[]; const q = { select: () => q, order: () => q, eq: (c: string, v: unknown) => { r = r.filter((x) => x[c] === v); return q; }, maybeSingle: async () => ({ data: r[0] ?? null, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: r, error: null }) }; return q; } } as unknown as SupabaseClient;
    const s = repositorioPagosSupabase(sb);
    expect(huella(await s.listar(admin))).toBe(huella(await w.repo.listar(admin)));
    expect(huella(await s.obtener(admin, w.pagos[0]!._id))).toBe(huella(await w.repo.obtener(admin, w.pagos[0]!._id)));
  });
});
