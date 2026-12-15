import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import { ErrorNegocio } from "./cluster-tipos";
import type { ColeccionEscritura } from "./cluster-mongo";
import type { Ejecutor } from "./cargos-tipos";
import type { DocBitacora, DocPago } from "./pagos-mongo";
import { docDePropietarioFila, huella, type DocPropietario, type FilaPropietario } from "./transformar";
import {
  repositoriosLiquidacionMongo, sha256Hex, tokenSeguro, type ColeccionesLiq, type DocAprobacionGasto, type DocGasto, type DocLiquidacion,
} from "./liquidacion-mongo";
import { repositoriosLiquidacionSupabase } from "./liquidacion-supabase";
import { errorDeFuncion } from "./cargos-supabase";
import { transaccionGenerica, coleccionesLiq, type CollectionDriver, type SesionLike } from "./transaccion-mongo";
import type { EntradaGasto } from "./liquidacion-tipos";

type Doc = Record<string, unknown> & { _id: string };
const coincide = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === "$and") return (v as Record<string, unknown>[]).every((s) => coincide(d, s));
    if (v && typeof v === "object" && "$in" in (v as object)) return ((v as { $in: unknown[] }).$in).includes(d[k]);
    return d[k] === v;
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
const P = (id: string, extra: Partial<FilaPropietario>): DocPropietario => docDePropietarioFila({
  id, nombre: id, email: `${id}@x.mx`, telefono: null, rfc: null, clabe: null, tipo_comision: "porcentaje", comision_valor: 5, comision_tope: null, comision_colocacion: 0, ...extra,
});
const pago = (id: string, prop: string, unidad: string, fecha: string, monto: number, liq: string | null = null): DocPago => ({
  _id: id, cargoId: `c-${id}`, contratoId: `k-${unidad}`, unidadId: unidad, propietarioId: prop, montoCentavos: monto * 100, fecha, metodo: "spei", comprobantePath: null,
  registradoPor: null, liquidacionId: liq, referencia: null, origen: "manual", creadoEn: "t",
});

function mundo(opts?: { hoy?: string; fallaBitacora?: () => boolean; umbral?: number }) {
  const m = {
    gastos: [] as DocGasto[], aprobaciones: [] as DocAprobacionGasto[], liquidaciones: [] as DocLiquidacion[], bitacora: [] as DocBitacora[],
    pagos: [
      pago("p1", "o1", "u1", "2026-03-10", 20000), pago("p2", "o2", "u2", "2026-03-10", 20000), pago("p3", "o3", "u3", "2026-03-10", 20000),
    ] as DocPago[],
    propietarios: [
      P("o1", {}), P("o2", { tipo_comision: "porcentaje_con_tope", comision_valor: 8, comision_tope: 500 }), P("o3", { tipo_comision: "fija", comision_valor: 450 }),
    ] as DocPropietario[],
    unidades: [
      { _id: "u1", propiedadId: "pr1", propietarioId: "o1", identificador: "A1", estado: "rentada" }, { _id: "u2", propiedadId: "pr2", propietarioId: "o2", identificador: "B1", estado: "rentada" },
      { _id: "u3", propiedadId: "pr3", propietarioId: "o3", identificador: "C1", estado: "rentada" },
    ] as never[],
    propiedades: [{ _id: "pr1", nombre: "Torre Sur", direccion: "x", ciudad: "x", propietarioId: "o1" }, { _id: "pr2", nombre: "Casas Norte", direccion: "x", ciudad: "x", propietarioId: "o2" }, { _id: "pr3", nombre: "Plaza", direccion: "x", ciudad: "x", propietarioId: "o3" }] as never[],
  };
  const cols: ColeccionesLiq = {
    gastos: col(m.gastos as never) as never, aprobaciones: col(m.aprobaciones as never) as never, liquidaciones: col(m.liquidaciones as never) as never, pagos: col(m.pagos as never) as never,
    propietarios: col(m.propietarios as never) as never, unidades: col(m.unidades) as never, propiedades: col(m.propiedades) as never,
    accionesLog: col(m.bitacora as never, () => { if (opts?.fallaBitacora?.()) throw new Error("bitácora caída"); }) as never,
  };
  const snap = () => structuredClone({ g: m.gastos, a: m.aprobaciones, l: m.liquidaciones, p: m.pagos, b: m.bitacora });
  let n = 0;
  const r = repositoriosLiquidacionMongo({
    lectura: cols, hoy: () => opts?.hoy ?? "2026-04-25", ahora: () => "2026-04-25T12:00:00.000Z", umbralAprobacionCentavos: async () => (opts?.umbral ?? 2000) * 100,
    nuevoToken: () => (++n).toString(16).padStart(64, "a"),
    enTransaccion: async (fn) => {
      const s = snap();
      try { return await fn(cols); } catch (e) {
        m.gastos.splice(0, m.gastos.length, ...s.g); m.aprobaciones.splice(0, m.aprobaciones.length, ...s.a); m.liquidaciones.splice(0, m.liquidaciones.length, ...s.l);
        m.pagos.splice(0, m.pagos.length, ...s.p); m.bitacora.splice(0, m.bitacora.length, ...s.b);
        throw e;
      }
    },
  });
  return { ...m, dG: m.gastos, dL: m.liquidaciones, gastos: r.gastos, liquidaciones: r.liquidaciones };
}
const admin: Actor = { rol: "admin" };
const persona: Ejecutor = { tipo: "usuario", id: "00000000-0000-0000-0000-0000000000aa" };
const agente: Ejecutor = { tipo: "agente", id: "agent:n8n" };
const codigo = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ErrorNegocio ? e.codigo : `otro:${(e as Error).message}`; } };
const gasto = (over: Partial<EntradaGasto> = {}): EntradaGasto => ({ unidadId: "u1", concepto: "Plomero", categoria: "mantenimiento", monto: 300, fecha: "2026-03-15", ...over });

describe("gastos · registrar y aprobación por umbral", () => {
  it("≤ umbral no requiere aprobación; > umbral cobrable queda pendiente; > umbral no cobrable no requiere", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 2000 }));
    await w.gastos.registrar(persona, gasto({ monto: 2000.01 }));
    await w.gastos.registrar(persona, gasto({ monto: 9000, cobrar: false }));
    expect(w.dG.map((g) => g.aprobacion)).toEqual(["no_requerida", "pendiente_aprobacion_propietario", "no_requerida"]);
    expect(w.dG[0]).toMatchObject({ propietarioId: "o1", montoCentavos: 200000, cobrarAPropietario: true, liquidacionId: null });
    expect(w.bitacora[0]).toMatchObject({ tipo: "expense_registered", minutos: 4, unidadId: "u1", payload: { aprobacion: "no_requerida" } });
  });
  it("valida entrada", async () => {
    const w = mundo();
    expect(await codigo(w.gastos.registrar(persona, gasto({ unidadId: "nada" })))).toBe("no_encontrado");
    expect(await codigo(w.gastos.registrar(persona, gasto({ concepto: "  " })))).toBe("datos_invalidos");
    expect(await codigo(w.gastos.registrar(persona, gasto({ monto: 0 })))).toBe("datos_invalidos");
    expect(await codigo(w.gastos.registrar(persona, gasto({ fecha: "2026-04-26" })))).toBe("datos_invalidos");
    expect(w.dG).toHaveLength(0);
  });
});

describe("gastos · actualizar y eliminar", () => {
  it("una aprobación solo vale para lo que el propietario vio", async () => {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ monto: 3000 }));
    const t1 = await w.gastos.solicitarAprobacion(persona, id);
    await w.gastos.decidirAprobacion(t1, "aprobar", "ok");
    expect(w.dG[0]!.aprobacion).toBe("aprobado");
    await w.gastos.actualizar(persona, id, { ...gasto({ monto: 3000 }), concepto: "Plomero (corrige texto)" });
    expect(w.dG[0]).toMatchObject({ aprobacion: "aprobado", aprobacionPor: expect.stringContaining("owner:"), concepto: "Plomero (corrige texto)" });
    await w.gastos.actualizar(persona, id, gasto({ monto: 3500 }));
    expect(w.dG[0]).toMatchObject({ aprobacion: "pendiente_aprobacion_propietario", aprobacionPor: null, aprobacionNota: null });
    await w.gastos.actualizar(persona, id, gasto({ monto: 100 }));
    expect(w.dG[0]!.aprobacion).toBe("no_requerida");
  });
  it("cambiar el monto de un gasto pendiente invalida el enlace vigente", async () => {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ monto: 3000 }));
    const t = await w.gastos.solicitarAprobacion(persona, id);
    await w.gastos.actualizar(persona, id, gasto({ monto: 3100 }));
    expect(w.aprobaciones[0]).toMatchObject({ decision: "reemplazado" });
    expect(await codigo(w.gastos.decidirAprobacion(t, "aprobar"))).toBe("enlace_invalido");
  });
  it("conserva el comprobante si no se manda uno nuevo; congela lo liquidado", async () => {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ comprobantePath: "u1/gastos/a.pdf" }));
    await w.gastos.actualizar(persona, id, gasto({ monto: 310 }));
    expect(w.dG[0]).toMatchObject({ comprobantePath: "u1/gastos/a.pdf", montoCentavos: 31000 });
    w.dG[0]!.liquidacionId = "liq";
    expect(await codigo(w.gastos.actualizar(persona, id, gasto({ monto: 5 })))).toBe("congelado");
    expect(await codigo(w.gastos.eliminar(persona, id))).toBe("congelado");
    expect(await codigo(w.gastos.eliminar(persona, "nada"))).toBe("no_encontrado");
  });
  it("eliminar borra también sus enlaces (cascade) y deja bitácora de 1 min", async () => {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ monto: 5000 }));
    await w.gastos.solicitarAprobacion(persona, id);
    await w.gastos.eliminar(persona, id);
    expect(w.dG).toHaveLength(0);
    expect(w.aprobaciones).toHaveLength(0);
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "expense_deleted", minutos: 1 });
  });
});

describe("gastos · enlace de aprobación del propietario (sin sesión)", () => {
  async function pendiente() {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ monto: 5000, proveedor: "Plomex" }));
    const token = await w.gastos.solicitarAprobacion(persona, id, 7);
    return { w, id, token };
  }
  it("el token es de 64 hex y en la base solo queda su SHA-256", async () => {
    expect(tokenSeguro()).toMatch(/^[0-9a-f]{64}$/);
    const { w, token } = await pendiente();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(w.aprobaciones)).not.toContain(token);
    expect(w.aprobaciones[0]!.tokenHash).toBe(await sha256Hex(token));
    expect(w.aprobaciones[0]!.expiraEn).toBe("2026-05-02T12:00:00.000Z");
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "expense_approval_requested", minutos: 2, payload: { vigencia_dias: 7 } });
  });
  it("consultar muestra el gasto con nombres, y distingue inválida / usada / expirada", async () => {
    const { w, token } = await pendiente();
    expect(await w.gastos.consultarAprobacion(token)).toMatchObject({ estado: "valida", gasto: { concepto: "Plomero", monto: 5000, proveedor: "Plomex", propiedad: "Torre Sur", unidad: "A1", propietario: "o1" } });
    for (const t of ["", "xyz", "a".repeat(64), "A".repeat(64)]) expect((await w.gastos.consultarAprobacion(t)).estado).toBe("invalida");
    w.aprobaciones[0]!.expiraEn = "2026-04-01T00:00:00.000Z";
    expect((await w.gastos.consultarAprobacion(token)).estado).toBe("expirada");
    expect(await codigo(w.gastos.decidirAprobacion(token, "aprobar"))).toBe("enlace_invalido");
  });
  it("aprobar: el gasto entra a la liquidación; queda registro del propietario como aprobador", async () => {
    const { w, token } = await pendiente();
    expect(await w.gastos.decidirAprobacion(token, "aprobar", "  de acuerdo  ")).toBe("aprobado");
    expect(w.dG[0]).toMatchObject({ aprobacion: "aprobado", aprobacionPor: "owner:o1", aprobacionNota: "de acuerdo", cobrarAPropietario: true });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "expense_approved", actorId: "owner:o1", aprobadoPor: "owner:o1", minutos: 1, payload: { canal: "enlace" } });
    expect((await w.gastos.consultarAprobacion(token)).estado).toBe("usada");
    expect(await codigo(w.gastos.decidirAprobacion(token, "rechazar"))).toBe("enlace_invalido"); // un solo uso
  });
  it("rechazar: ya no se le cobra al propietario", async () => {
    const { w, token } = await pendiente();
    expect(await w.gastos.decidirAprobacion(token, "rechazar")).toBe("rechazado");
    expect(w.dG[0]).toMatchObject({ aprobacion: "rechazado", cobrarAPropietario: false });
    expect(w.bitacora.at(-1)!.tipo).toBe("expense_rejected");
  });
  it("un enlace nuevo reemplaza al anterior; solo gastos pendientes; vigencia 1–30 días", async () => {
    const { w, id, token } = await pendiente();
    const t2 = await w.gastos.solicitarAprobacion(persona, id);
    expect(t2).not.toBe(token);
    expect(await codigo(w.gastos.decidirAprobacion(token, "aprobar"))).toBe("enlace_invalido");
    expect(await w.gastos.decidirAprobacion(t2, "aprobar")).toBe("aprobado");
    expect(await codigo(w.gastos.solicitarAprobacion(persona, id))).toBe("datos_invalidos"); // ya no está pendiente
    expect(await codigo(w.gastos.solicitarAprobacion(persona, id, 0))).toBe("datos_invalidos");
    expect(await codigo(w.gastos.solicitarAprobacion(persona, id, 31))).toBe("datos_invalidos");
    expect(await codigo(w.gastos.decidirAprobacion(t2, "quizá" as never))).toBe("datos_invalidos");
  });
});

describe("liquidaciones · generar (generate_settlement)", () => {
  it("usa el modelo comercial de cada propietario y guarda la foto", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 300 }));
    const [r1, r2, r3] = [await w.liquidaciones.generar(persona, "o1", "2026-03-01"), await w.liquidaciones.generar(persona, "o2", "2026-03-01"), await w.liquidaciones.generar(persona, "o3", "2026-03-01")];
    expect(r1).toMatchObject({ creada: true, rentasCobradas: 20000, comision: 1000, gastos: 300, neto: 18700, comisionTipo: "porcentaje", comisionPct: 5 });
    expect(r2).toMatchObject({ comision: 500, neto: 19500, comisionTipo: "porcentaje_con_tope" });
    expect(r3).toMatchObject({ comision: 450, neto: 19550, comisionTipo: "fija", comisionPct: 0 });
    expect(w.dL.find((l) => l.propietarioId === "o2")).toMatchObject({ comisionValor: 8, comisionTope: 500, estado: "borrador" });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "settlement_generated", minutos: 10, payload: { comision_tipo: "fija", creada: true } });
  });
  it("neto = cobrado − comisión − gastos + saldo (identidad del CHECK)", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 1234.56 }));
    await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    const l = w.dL[0]!;
    expect(l.netoCentavos).toBe(l.rentasCentavos - l.comisionCentavos - l.gastosCentavos + l.saldoAnteriorCentavos);
  });
  it("alcance: lo cobrable sin liquidar anterior al fin del periodo; lo posterior queda fuera", async () => {
    const w = mundo();
    w.pagos.push(pago("tarde", "o1", "u1", "2026-04-02", 5000), pago("rezagado", "o1", "u1", "2026-02-20", 1000));
    const r = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(r.rentasCobradas).toBe(21000); // marzo + un pago de febrero capturado tarde, sin el de abril
  });
  it("gastos pendientes de aprobación o rechazados no cuentan; se informan aparte", async () => {
    const w = mundo();
    const id = await w.gastos.registrar(persona, gasto({ monto: 5000 }));
    await w.gastos.registrar(persona, gasto({ monto: 100 }));
    let r = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(r).toMatchObject({ gastos: 100, gastosPendientes: 1, gastosPendientesMonto: 5000 });
    const t = await w.gastos.solicitarAprobacion(persona, id);
    await w.gastos.decidirAprobacion(t, "aprobar");
    r = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(r).toMatchObject({ creada: false, gastos: 5100, gastosPendientes: 0 });
    expect(w.dL).toHaveLength(1);
  });
  it("arrastra un neto negativo de la liquidación previa (aunque ya esté pagada)", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 1500, unidadId: "u1", fecha: "2026-02-10" }));
    w.pagos.splice(0, 1); // marzo sin cobros para o1; febrero con gasto de 1,500
    await w.liquidaciones.generar(persona, "o1", "2026-02-01");
    expect(w.dL[0]!.netoCentavos).toBe(-150000);
    await w.liquidaciones.marcarPagada(persona, w.dL[0]!._id, "2026-04-20");
    expect(w.dL[0]!).toMatchObject({ estado: "pagada", montoTransferidoCentavos: 0 });
    w.pagos.push(pago("m1", "o1", "u1", "2026-03-12", 10000));
    const r = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(r).toMatchObject({ saldoAnterior: -1500, rentasCobradas: 10000, comision: 500, neto: 8000 });
  });
  it("validaciones y orden de cierre", async () => {
    const w = mundo();
    expect(await codigo(w.liquidaciones.generar(persona, "o1", "2026-03-02"))).toBe("periodo_invalido");
    expect(await codigo(w.liquidaciones.generar(persona, "o1", "2026-05-01"))).toBe("periodo_invalido");
    expect(await codigo(w.liquidaciones.generar(persona, "nadie", "2026-03-01"))).toBe("no_encontrado");
    expect(await codigo(w.liquidaciones.generar(persona, "o1", "2026-03-01"))).toBe("ok");
    expect(await codigo(w.liquidaciones.generar(persona, "o1", "2026-04-01"))).toBe("liquidacion_previa_abierta"); // marzo sigue en borrador
    const vacio = mundo();
    vacio.pagos.splice(0);
    expect(await codigo(vacio.liquidaciones.generar(persona, "o1", "2026-03-01"))).toBe("sin_movimientos");
  });
  it("un agente (n8n) puede generarla, y un periodo pagado ya no se recalcula", async () => {
    const w = mundo();
    expect(await codigo(w.liquidaciones.generar(agente, "o1", "2026-03-01"))).toBe("ok");
    await w.liquidaciones.marcarPagada(persona, w.dL[0]!._id, "2026-04-20", null, "SPEI123");
    expect(await codigo(w.liquidaciones.generar(agente, "o1", "2026-03-01"))).toBe("congelado");
  });
  it("eliminar borrador: solo borradores", async () => {
    const w = mundo();
    await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    await w.liquidaciones.generar(persona, "o2", "2026-03-01");
    await w.liquidaciones.eliminarBorrador(persona, w.dL[0]!._id);
    expect(w.dL.map((l) => l.propietarioId)).toEqual(["o2"]);
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "settlement_draft_deleted", minutos: 1 });
    await w.liquidaciones.marcarPagada(persona, w.dL[0]!._id, "2026-04-20", null, "R");
    expect(await codigo(w.liquidaciones.eliminarBorrador(persona, w.dL[0]!._id))).toBe("congelado");
    expect(await codigo(w.liquidaciones.eliminarBorrador(persona, "nada"))).toBe("no_encontrado");
  });
});

describe("liquidaciones · marcar pagada (cierre atómico)", () => {
  it("estampa pagos y gastos, congela lo liquidado y registra la transferencia", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 300 }));
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    await w.liquidaciones.marcarPagada(persona, id, "2026-04-20", 18700, " SPEI-0001 ");
    expect(w.dL[0]).toMatchObject({ estado: "pagada", fechaPago: "2026-04-20", montoTransferidoCentavos: 1870000, referenciaPago: "SPEI-0001", pagadaPor: persona.id });
    expect(w.pagos.find((x) => x._id === "p1")!.liquidacionId).toBe(id);
    expect(w.pagos.find((x) => x._id === "p2")!.liquidacionId).toBeNull(); // otro propietario
    expect(w.dG[0]!.liquidacionId).toBe(id);
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "settlement_paid", minutos: 6, payload: { monto_transferido: 18700, referencia: "SPEI-0001" } });
    expect(await codigo(w.gastos.eliminar(persona, w.dG[0]!._id))).toBe("congelado");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "x"))).toBe("congelado"); // ya pagada
  });
  it("exige liquidación vigente: movimientos nuevos la desactualizan", async () => {
    const w = mundo();
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    w.pagos.push(pago("nuevo", "o1", "u1", "2026-03-20", 100));
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "R"))).toBe("desactualizada");
    await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "R"))).toBe("ok");
  });
  it("un gasto pendiente de aprobación no se estampa y sigue disponible para el mes siguiente", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 5000 }));
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    await w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "R");
    expect(w.dG[0]!.liquidacionId).toBeNull();
  });
  it("valida monto, referencia, fecha y orden", async () => {
    const w = mundo();
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", 100, "R"))).toBe("monto_no_coincide");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "  "))).toBe("datos_invalidos");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "x".repeat(121)))).toBe("datos_invalidos");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-26", null, "R"))).toBe("datos_invalidos");
    expect(await codigo(w.liquidaciones.marcarPagada(persona, "nada", "2026-04-20", null, "R"))).toBe("no_encontrado");
    const abril = { ...structuredClone(w.dL[0]!), _id: "abril", periodo: "2026-04-01" };
    w.dL.push(abril);
    expect(await codigo(w.liquidaciones.marcarPagada(persona, abril._id, "2026-04-20", null, "R"))).toBe("liquidacion_previa_abierta");
  });
  it("es atómico: si falla la bitácora no queda nada estampado ni pagado", async () => {
    let falla = false;
    const w = mundo({ fallaBitacora: () => falla });
    await w.gastos.registrar(persona, gasto({ monto: 300 }));
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    falla = true;
    expect(await codigo(w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "R"))).toContain("otro:bitácora");
    expect(w.dL[0]!.estado).toBe("borrador");
    expect(w.pagos.every((x) => x.liquidacionId === null)).toBe(true);
    expect(w.dG[0]!.liquidacionId).toBeNull();
  });
});

describe("liquidaciones · lectura y aislamiento", () => {
  it("cada propietario solo ve lo suyo; movimientos por liquidación", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 300 }));
    await w.gastos.registrar(persona, gasto({ unidadId: "u2", monto: 50 }));
    const { id } = await w.liquidaciones.generar(persona, "o1", "2026-03-01");
    await w.liquidaciones.generar(persona, "o2", "2026-03-01");
    const o1: Actor = { rol: "propietario", propietarioId: "o1" };
    expect((await w.liquidaciones.listar(o1)).map((l) => l.propietarioId)).toEqual(["o1"]);
    expect(await w.liquidaciones.obtener(o1, w.dL[1]!._id)).toBeNull();
    expect((await w.gastos.listar(o1)).map((g) => g.unidadId)).toEqual(["u1"]);
    expect(await w.gastos.listar({ rol: "propietario", propietarioId: "" })).toEqual([]);
    expect((await w.liquidaciones.movimientos(o1, { propietarioId: "o1", liquidacionId: null })).pagos).toHaveLength(1);
    expect(await w.liquidaciones.movimientos(o1, { propietarioId: "o2", liquidacionId: null })).toEqual({ pagos: [], gastos: [] });
    await w.liquidaciones.marcarPagada(persona, id, "2026-04-20", null, "R");
    const mv = await w.liquidaciones.movimientos(o1, { propietarioId: "o1", liquidacionId: id });
    expect(mv.pagos.map((x) => x.monto)).toEqual([20000]);
    expect(mv.gastos.map((x) => x.monto)).toEqual([300]);
    expect((await w.liquidaciones.movimientos(admin, { propietarioId: "o1", liquidacionId: null })).pagos).toHaveLength(0);
  });
});

describe("transacción de Atlas para gastos y liquidaciones", () => {
  it("las ocho colecciones comparten la sesión", async () => {
    const llamadas: unknown[] = [];
    const cd: CollectionDriver = {
      find: (_f, o) => ({ toArray: async () => { llamadas.push(o?.session); return []; } }), findOne: async (_f, o) => { llamadas.push(o?.session); return null; },
      insertOne: async (_d, o) => { llamadas.push(o?.session); }, replaceOne: async (_f, _d, o) => { llamadas.push(o?.session); }, deleteOne: async (_f, o) => { llamadas.push(o?.session); },
    };
    const nombres: string[] = [];
    const db = { collection: (n: string) => { nombres.push(n); return cd; } };
    const sesion: SesionLike = { withTransaction: async (fn) => fn(), endSession: async () => {} };
    await transaccionGenerica({ startSession: () => sesion }, (s) => coleccionesLiq(db, s))(async (c) => {
      await c.gastos.findOne({}); await c.liquidaciones.replaceOne({}, {} as never); await c.pagos.insertOne({} as never); await c.aprobaciones.deleteOne({}); await c.accionesLog.insertOne({} as never);
    });
    expect(llamadas.every((s) => s === sesion)).toBe(true);
    expect(nombres.sort()).toEqual(["accionesLog", "aprobacionesGasto", "gastos", "liquidaciones", "pagos", "propiedades", "propietarios", "unidades"]);
  });
});

describe("Supabase: mapeo de RPC, errores y lectura", () => {
  it("llama cada función con sus parámetros", async () => {
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const sb = { rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: n === "generate_settlement" ? { id: "L", creada: true, rentas_cobradas: 100, comision_pct: 5, comision_tipo: "porcentaje", comision: 5, gastos: 0, saldo_anterior: 0, neto: 95, gastos_pendientes: 1, gastos_pendientes_monto: 3000 } : "ok", error: null }; } } as unknown as SupabaseClient;
    const { gastos, liquidaciones } = repositoriosLiquidacionSupabase(sb);
    await gastos.registrar(persona, gasto({ proveedor: "P" }), 3);
    await gastos.actualizar(persona, "g1", { concepto: "x", categoria: "luz", monto: 5, fecha: "2026-03-01" });
    await gastos.solicitarAprobacion(persona, "g1", 10);
    await gastos.decidirAprobacion("t".repeat(64), "rechazar", "no");
    expect(await liquidaciones.generar(agente, "o1", "2026-03-01")).toMatchObject({ id: "L", creada: true, neto: 95, gastosPendientes: 1, gastosPendientesMonto: 3000 });
    await liquidaciones.marcarPagada(persona, "L", "2026-04-20", 95, "REF");
    await liquidaciones.eliminarBorrador(persona, "L");
    expect(llamadas.map((l) => l.n)).toEqual(["register_expense", "update_expense", "request_expense_approval", "decide_expense_approval", "generate_settlement", "marcar_liquidacion_pagada", "delete_settlement_draft"]);
    expect(llamadas[0]!.a).toMatchObject({ p_unidad_id: "u1", p_concepto: "Plomero", p_categoria: "mantenimiento", p_cobrar: true, p_proveedor: "P", p_actor_id: persona.id, p_minutes: 3 });
    expect(llamadas[2]!.a).toMatchObject({ p_gasto_id: "g1", p_dias: 10 });
    expect(llamadas[4]!.a).toMatchObject({ p_propietario_id: "o1", p_actor_id: "agent:n8n" });
    expect(llamadas[5]!.a).toMatchObject({ p_id: "L", p_monto_transferido: 95, p_referencia: "REF" });
  });
  it("traduce los errores de las funciones a los mismos códigos", () => {
    const c = (msg: string, code = "P0001") => { const e = errorDeFuncion({ code, message: msg }); return e instanceof ErrorNegocio ? e.codigo : "otro"; };
    expect(c("Cierra primero la liquidación pendiente de 2026-02", "23514")).toBe("liquidacion_previa_abierta");
    expect(c("La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada", "23514")).toBe("desactualizada");
    expect(c("El monto transferido (1) no coincide con el neto de la liquidación (2)", "23514")).toBe("monto_no_coincide");
    expect(c("La liquidación ya está pagada", "23514")).toBe("congelado");
    expect(c("La liquidación de ese periodo ya está pagada")).toBe("congelado");
    expect(c("No hay movimientos que liquidar en este periodo")).toBe("sin_movimientos");
    expect(c("Este enlace ya se usó")).toBe("enlace_invalido");
    expect(c("El enlace venció: pide uno nuevo a tu administrador")).toBe("enlace_invalido");
    expect(c("La liquidación no existe", "23514")).toBe("no_encontrado");
  });
  it("listar liquidaciones y gastos coincide con Mongo", async () => {
    const w = mundo();
    await w.gastos.registrar(persona, gasto({ monto: 300, proveedor: "P" }));
    await w.liquidaciones.generar(persona, "o2", "2026-03-01");
    const filasL = w.dL.map((l) => ({ id: l._id, propietario_id: l.propietarioId, periodo: l.periodo, rentas_cobradas: l.rentasCentavos / 100, comision_pct: l.comisionPct, comision_tipo: l.comisionTipo, comision_valor: l.comisionValor, comision_tope: l.comisionTope, comision: l.comisionCentavos / 100, gastos: l.gastosCentavos / 100, saldo_anterior: l.saldoAnteriorCentavos / 100, neto: l.netoCentavos / 100, estado: l.estado, fecha_pago: l.fechaPago, monto_transferido: null, referencia_pago: null }));
    const filasG = w.dG.map((g) => ({ id: g._id, unidad_id: g.unidadId, concepto: g.concepto, categoria: g.categoria, monto: g.montoCentavos / 100, fecha: g.fecha, proveedor: g.proveedor, comprobante_path: g.comprobantePath, cobrar_a_propietario: g.cobrarAPropietario, liquidacion_id: g.liquidacionId, aprobacion: g.aprobacion, aprobacion_por: null, aprobacion_en: null, aprobacion_nota: null, unidades: { propiedades: { propietario_id: g.propietarioId } } }));
    const sb = { from: (t: string) => { let r = [...(t === "liquidaciones" ? filasL : filasG)] as Record<string, unknown>[]; const q = { select: () => q, order: () => q, eq: (c: string, v: unknown) => { r = r.filter((x) => x[c] === v); return q; }, maybeSingle: async () => ({ data: r[0] ?? null, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: r, error: null }) }; return q; } } as unknown as SupabaseClient;
    const s = repositoriosLiquidacionSupabase(sb);
    expect(huella(await s.liquidaciones.listar(admin))).toBe(huella(await w.liquidaciones.listar(admin)));
    expect(huella(await s.gastos.listar(admin))).toBe(huella(await w.gastos.listar(admin)));
    expect(huella(await s.gastos.obtener(admin, w.dG[0]!._id))).toBe(huella(await w.gastos.obtener(admin, w.dG[0]!._id)));
  });
});
