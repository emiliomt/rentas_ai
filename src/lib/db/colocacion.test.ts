import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "./tipos";
import type { Ejecutor } from "./cargos-tipos";
import { col, codigo, transaccional } from "./doble-coleccion";
import { repositorioColocacionMongo, type ColeccionesColocacion, type DocAplicante } from "./colocacion-mongo";
import { repositorioColocacionSupabase } from "./colocacion-supabase";
import { calcularEvaluacion, REGLAS_POR_DEFECTO } from "@/domain/evaluacion-aplicante";
import { huella } from "./transformar";
import type { DocBitacora } from "./pagos-mongo";

const admin: Actor = { rol: "admin" };
const persona: Ejecutor = { tipo: "usuario", id: "u-1" };
const agente: Ejecutor = { tipo: "agente", id: "agent:n8n" };
const refs = [{ nombre: "Luis", telefono: "8111111111" }, { nombre: "Eva", telefono: "8122222222" }];
const todoBien = { nombre: "Ana", renta_propuesta: 10000, ingreso_mensual_declarado: 35000, ingreso_verificado: true, empleador: "ACME", antiguedad_meses: 24, buro_resultado: "sin_atrasos" as const, referencias: refs };

function mundo(config?: Record<string, unknown>) {
  const aplicantes: DocAplicante[] = [], bitacora: DocBitacora[] = [];
  const unidades = [
    { _id: "u1", propiedadId: "pr1", propietarioId: "o1", identificador: "A1", estado: "vacia" },
    { _id: "u2", propiedadId: "pr1", propietarioId: "o1", identificador: "A2", estado: "rentada" },
    { _id: "u3", propiedadId: "pr1", propietarioId: "o1", identificador: "A3", estado: "mantenimiento" },
  ];
  const inquilinos: Record<string, unknown>[] = [] as never, contratos: Record<string, unknown>[] = [] as never;
  const configuracion = [{ _id: "global", comisionDefaultPct: 5, diasGracia: 3, diasAvisoPrevio: 3, ...(config ?? {}) }];
  const cols: ColeccionesColocacion = {
    aplicantes: col(aplicantes as never) as never, unidades: col(unidades as never) as never, inquilinos: col(inquilinos as never) as never,
    contratos: col(contratos as never) as never, configuracion: col(configuracion as never) as never, accionesLog: col(bitacora as never) as never,
  };
  const repo = repositorioColocacionMongo({ lectura: cols, ahora: () => "2026-04-25T12:00:00.000Z", enTransaccion: transaccional([aplicantes as never, unidades as never, inquilinos as never, contratos as never, bitacora as never], cols) });
  return { repo, aplicantes, unidades, inquilinos, contratos, bitacora };
}
async function enEvaluacion(w: ReturnType<typeof mundo>, datos: Record<string, unknown> = todoBien, unidadId = "u1") {
  const id = await w.repo.crear(persona, { unidadId, nombre: "Ana", rentaPropuesta: 10000 });
  await w.repo.actualizar(persona, id, datos);
  await w.repo.moverEtapa(persona, id, "evaluacion");
  return id;
}

describe("evaluación (espejo de calcular_evaluacion)", () => {
  const base = { rentaPropuesta: 10000, ingresoMensualDeclarado: 35000, ingresoVerificado: true, buroResultado: "sin_atrasos", referencias: refs, antiguedadMeses: 24 };
  it("cumple todo", () => {
    const e = calcularEvaluacion(base, REGLAS_POR_DEFECTO);
    expect(e.cumpleTodo).toBe(true);
    expect(e.reglas.map((r) => r.clave)).toEqual(["ingreso", "buro", "referencias", "antiguedad"]);
    expect(e.reglas[0]).toMatchObject({ requisito: "Ingreso mensual ≥ 3× la renta", detalle: "Ingreso $35,000.00 vs. $30,000.00 requeridos (verificado)" });
  });
  it("ingreso justo en el límite cumple; por debajo no; sin datos dice qué falta", () => {
    expect(calcularEvaluacion({ ...base, ingresoMensualDeclarado: 30000, ingresoVerificado: false }, REGLAS_POR_DEFECTO).reglas[0]).toMatchObject({ cumple: true, detalle: expect.stringContaining("(sin verificar)") });
    expect(calcularEvaluacion({ ...base, ingresoMensualDeclarado: 29999.99 }, REGLAS_POR_DEFECTO).reglas[0]!.cumple).toBe(false);
    expect(calcularEvaluacion({ ...base, rentaPropuesta: null }, REGLAS_POR_DEFECTO).reglas[0]!.detalle).toBe("Falta capturar la renta propuesta");
    expect(calcularEvaluacion({ ...base, ingresoMensualDeclarado: null }, REGLAS_POR_DEFECTO).reglas[0]!.detalle).toBe("Falta capturar el ingreso mensual");
  });
  it("buró, referencias incompletas y antigüedad", () => {
    expect(calcularEvaluacion({ ...base, buroResultado: "atrasos_graves" }, REGLAS_POR_DEFECTO).reglas[1]).toMatchObject({ cumple: false, detalle: "Atrasos graves" });
    expect(calcularEvaluacion({ ...base, buroResultado: "atrasos_leves" }, REGLAS_POR_DEFECTO).reglas[1]).toMatchObject({ cumple: true, detalle: "Atrasos leves" });
    expect(calcularEvaluacion({ ...base, buroResultado: null }, REGLAS_POR_DEFECTO).reglas[1]!.detalle).toBe("Falta el resultado de buró");
    expect(calcularEvaluacion({ ...base, referencias: [...refs.slice(0, 1), { nombre: "Sin tel" }, { telefono: "1" }] }, REGLAS_POR_DEFECTO).reglas[2]).toMatchObject({ cumple: false, detalle: "1 referencia(s) completa(s)" });
    expect(calcularEvaluacion({ ...base, antiguedadMeses: 5 }, REGLAS_POR_DEFECTO).reglas[3]!.cumple).toBe(false);
    expect(calcularEvaluacion({ ...base, antiguedadMeses: null }, REGLAS_POR_DEFECTO).reglas[3]!.detalle).toBe("Falta la antigüedad laboral");
  });
  it("0 / false desactiva la regla", () => {
    const e = calcularEvaluacion({ rentaPropuesta: null, ingresoMensualDeclarado: null, ingresoVerificado: false, buroResultado: null, referencias: [], antiguedadMeses: null },
      { ingresoMultiplo: 0, buroSinGraves: false, minReferencias: 0, antiguedadMinMeses: 0 });
    expect(e.cumpleTodo).toBe(true);
    expect(e.reglas.every((r) => !r.activa && r.detalle === "Regla desactivada")).toBe(true);
  });
});

describe("colocación · unidad y alta de aplicantes", () => {
  it("crear en unidad vacía la pone en colocación; solo en vacías o en colocación", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: " Ana ", telefono: "81", email: "ANA@X.MX", rentaPropuesta: 9500.5 });
    expect(w.unidades[0]!.estado).toBe("en_colocacion");
    expect(w.aplicantes[0]).toMatchObject({ _id: id, etapa: "prospecto", nombre: "Ana", email: "ana@x.mx", rentaPropuestaCentavos: 950050 });
    expect(w.bitacora.map((b) => b.tipo)).toEqual(["placement_started", "applicant_created"]);
    await w.repo.crear(persona, { unidadId: "u1", nombre: "Beto" }); // ya en colocación: no repite el evento
    expect(w.bitacora.filter((b) => b.tipo === "placement_started")).toHaveLength(1);
    expect(await codigo(w.repo.crear(persona, { unidadId: "u2", nombre: "X" }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.crear(persona, { unidadId: "nada", nombre: "X" }))).toBe("no_encontrado");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", nombre: "  " }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.crear(persona, { unidadId: "u1", nombre: "X", rentaPropuesta: 0 }))).toBe("datos_invalidos");
  });
  it("todo lo que escribe es solo de personas", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana" });
    for (const op of [
      () => w.repo.crear(agente, { unidadId: "u1", nombre: "X" }), () => w.repo.fijarColocacion(agente, "u1", false), () => w.repo.actualizar(agente, id, { notas: "x" }),
      () => w.repo.moverEtapa(agente, id, "documentos"), () => w.repo.agregarDocumento(agente, id, { tipo: "otro", path: `aplicantes/${id}/a.pdf` }),
      () => w.repo.quitarDocumento(agente, id, "x"), () => w.repo.decidir(agente, id, "aprobado"), () => w.repo.convertirAContrato(agente, id, { renta: 1, deposito: 0, diaPago: 1, fechaInicio: "2026-05-01", fechaFin: "2027-05-01" }),
      () => w.repo.marcarEntregado(agente, id),
    ]) expect(await codigo(op())).toBe("solo_humano");
  });
  it("iniciar/terminar colocación de una unidad", async () => {
    const w = mundo();
    await w.repo.fijarColocacion(persona, "u1", true);
    expect(w.unidades[0]!.estado).toBe("en_colocacion");
    await w.repo.fijarColocacion(persona, "u1", true); // idempotente
    expect(await codigo(w.repo.fijarColocacion(persona, "u2", true))).toBe("datos_invalidos"); // rentada
    await w.repo.fijarColocacion(persona, "u1", false);
    expect(w.unidades[0]!.estado).toBe("vacia");
    expect(w.bitacora.map((b) => b.tipo)).toEqual(["placement_started", "placement_stopped"]);
    await w.repo.fijarColocacion(persona, "u3", false); // sin colocación: no hace nada
    expect(w.unidades[2]!.estado).toBe("mantenimiento");
  });
});

describe("colocación · captura, etapas y documentos", () => {
  it("solo acepta los campos permitidos y valida cada uno", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana" });
    expect(await codigo(w.repo.actualizar(persona, id, { edad: 30 } as never))).toBe("datos_invalidos");
    expect(await codigo(w.repo.actualizar(persona, id, { estado_civil: "x" } as never))).toBe("datos_invalidos");
    for (const malo of [{ nombre: "" }, { renta_propuesta: 0 }, { ingreso_mensual_declarado: -1 }, { antiguedad_meses: 1201 }, { antiguedad_meses: 1.5 }, { buro_resultado: "otro" }, { referencias: Array(11).fill({}) }, { notas: "x".repeat(2001) }, { ingreso_verificado: true }]) {
      expect(await codigo(w.repo.actualizar(persona, id, malo as never))).toBe("datos_invalidos");
    }
    await w.repo.actualizar(persona, id, { ingreso_mensual_declarado: 30000, ingreso_verificado: true, buro_resultado: "sin_historial", notas: "  ok  ", telefono: "", email: " A@B.MX " });
    expect(w.aplicantes[0]).toMatchObject({ ingresoMensualCentavos: 3000000, ingresoVerificado: true, buroResultado: "sin_historial", notas: "ok", telefono: null, email: "a@b.mx" });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "applicant_updated", minutos: 0, payload: { campos: expect.arrayContaining(["notas", "email"]) } });
  });
  it("mover entre etapas previas, en cualquier sentido; aprobar/rechazar no es una etapa", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana" });
    await w.repo.moverEtapa(persona, id, "evaluacion");
    await w.repo.moverEtapa(persona, id, "documentos");
    await w.repo.moverEtapa(persona, id, "documentos"); // sin cambio, sin bitácora
    expect(w.bitacora.filter((b) => b.tipo === "applicant_stage_changed")).toHaveLength(2);
    expect(await codigo(w.repo.moverEtapa(persona, id, "aprobado" as never))).toBe("datos_invalidos");
    expect(await codigo(w.repo.moverEtapa(persona, "nada", "documentos"))).toBe("no_encontrado");
  });
  it("documentos: tipo válido, ruta del propio aplicante, máximo 30, y quitar devuelve el path", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana" });
    const ruta = `aplicantes/${id}/ine.pdf`;
    expect(await codigo(w.repo.agregarDocumento(persona, id, { tipo: "foto", path: ruta }))).toBe("datos_invalidos");
    expect(await codigo(w.repo.agregarDocumento(persona, id, { tipo: "otro", path: "aplicantes/otro/ine.pdf" }))).toBe("datos_invalidos");
    await w.repo.agregarDocumento(persona, id, { tipo: "identificacion", path: ruta, nombre: "INE" });
    expect(w.aplicantes[0]!.documentos[0]).toMatchObject({ tipo: "identificacion", path: ruta, nombre: "INE" });
    expect((await w.repo.obtener(admin, id))!.documentos[0]).toMatchObject({ tipo: "identificacion", nombre: "INE", subidoAt: "2026-04-25T12:00:00.000Z" });
    expect(await w.repo.quitarDocumento(persona, id, "no-existe")).toBeNull();
    expect(await w.repo.quitarDocumento(persona, id, ruta)).toBe(ruta);
    expect(w.aplicantes[0]!.documentos).toHaveLength(0);
    for (let i = 0; i < 30; i++) await w.repo.agregarDocumento(persona, id, { tipo: "otro", path: `aplicantes/${id}/${i}.pdf` });
    expect(await codigo(w.repo.agregarDocumento(persona, id, { tipo: "otro", path: `aplicantes/${id}/31.pdf` }))).toBe("datos_invalidos");
  });
});

describe("colocación · decisión humana, contrato y entrega", () => {
  it("evaluar usa las reglas configurables (y solo lo ve un administrador)", async () => {
    const w = mundo({ colocacion: { ingresoMultiplo: 5, buroSinGraves: true, minReferencias: 2, antiguedadMinMeses: 6 } });
    const id = await enEvaluacion(w);
    expect((await w.repo.evaluar(admin, id)).reglas[0]).toMatchObject({ cumple: false, requisito: "Ingreso mensual ≥ 5× la renta" });
    expect(await codigo(w.repo.evaluar({ rol: "propietario", propietarioId: "o1" }, id))).toBe("solo_humano");
    expect(await codigo(w.repo.evaluar(admin, "nada"))).toBe("no_encontrado");
  });
  it("decidir exige etapa de evaluación; rechazar pide motivo; aprobar sin cumplir pide justificación", async () => {
    const w = mundo();
    const id = await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana", rentaPropuesta: 10000 });
    expect(await codigo(w.repo.decidir(persona, id, "aprobado", "x"))).toBe("datos_invalidos"); // aún prospecto
    await w.repo.moverEtapa(persona, id, "evaluacion");
    expect(await codigo(w.repo.decidir(persona, id, "rechazado"))).toBe("datos_invalidos");
    expect(await codigo(w.repo.decidir(persona, id, "aprobado"))).toBe("datos_invalidos"); // no cumple y sin motivo
    expect(await codigo(w.repo.decidir(persona, id, "quizá" as never))).toBe("datos_invalidos");
    await w.repo.decidir(persona, id, "aprobado", "  Tiene aval solidario  ");
    expect(w.aplicantes[0]).toMatchObject({ etapa: "aprobado", decididoPor: "u-1", decisionMotivo: "Tiene aval solidario" });
    expect((await w.repo.obtener(admin, id))!.evaluacionAlDecidir).toMatchObject({ cumpleTodo: false });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "applicant_approved", minutos: 5, aprobadoPor: "u-1", payload: { cumple_todo: false } });
    expect(await codigo(w.repo.actualizar(persona, id, { notas: "tarde" }))).toBe("datos_invalidos"); // ya con decisión
    expect(await codigo(w.repo.moverEtapa(persona, id, "documentos"))).toBe("datos_invalidos");
  });
  it("cumpliendo todo se aprueba sin motivo; rechazar con motivo", async () => {
    const w = mundo();
    const a = await enEvaluacion(w);
    await w.repo.decidir(persona, a, "aprobado");
    expect(w.aplicantes[0]!.etapa).toBe("aprobado");
    const b = await w.repo.crear(persona, { unidadId: "u1", nombre: "Beto" });
    await w.repo.moverEtapa(persona, b, "evaluacion");
    await w.repo.decidir(persona, b, "rechazado", "Buró con atrasos");
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "applicant_rejected", minutos: 3 });
  });
  it("convertir crea inquilino (con su perfil) y contrato en borrador; un solo aplicante en contrato por unidad", async () => {
    const w = mundo();
    const id = await enEvaluacion(w);
    const dc = { renta: 10000, deposito: 10000, diaPago: 5, fechaInicio: "2026-05-01", fechaFin: "2027-05-01" };
    expect(await codigo(w.repo.convertirAContrato(persona, id, dc))).toBe("datos_invalidos"); // no aprobado
    await w.repo.decidir(persona, id, "aprobado");
    for (const malo of [{ renta: 0 }, { deposito: -1 }, { diaPago: 29 }, { diaPago: 0 }, { fechaFin: "2026-05-01" }]) expect(await codigo(w.repo.convertirAContrato(persona, id, { ...dc, ...malo }))).toBe("datos_invalidos");
    const r = await w.repo.convertirAContrato(persona, id, dc);
    expect(w.aplicantes[0]).toMatchObject({ etapa: "contrato", inquilinoId: r.inquilinoId, contratoId: r.contratoId });
    expect(w.inquilinos[0]).toMatchObject({ _id: r.inquilinoId, nombre: "Ana", perfil: { ingresoMensualCentavos: 3500000, ingresoVerificado: true, empleador: "ACME", antiguedadMeses: 24, buroResultado: "sin_atrasos" } });
    expect(w.contratos[0]).toMatchObject({ _id: r.contratoId, propietarioId: "o1", unidadId: "u1", rentaCentavos: 1000000, estado: "borrador", diaPago: 5, garantia: { tiene: false } });
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "applicant_converted", minutos: 15, contratoId: r.contratoId });
    expect(await codigo(w.repo.fijarColocacion(persona, "u1", false))).toBe("datos_invalidos"); // contrato en curso
    // Otro aprobado en la misma unidad no puede pasar a contrato.
    const otro = await enEvaluacion(w);
    await w.repo.decidir(persona, otro, "aprobado");
    expect(await codigo(w.repo.convertirAContrato(persona, otro, dc))).toBe("datos_invalidos");
    expect(w.contratos).toHaveLength(1);
  });
  it("no convierte si la unidad ya tiene contrato activo; atómico ante falla", async () => {
    const w = mundo();
    const id = await enEvaluacion(w);
    await w.repo.decidir(persona, id, "aprobado");
    w.contratos.push({ _id: "viejo", unidadId: "u1", estado: "activo" });
    const dc = { renta: 1, deposito: 0, diaPago: 1, fechaInicio: "2026-05-01", fechaFin: "2027-05-01" };
    expect(await codigo(w.repo.convertirAContrato(persona, id, dc))).toBe("datos_invalidos");
    expect(w.inquilinos).toHaveLength(0);
    expect(w.aplicantes[0]!.etapa).toBe("aprobado");
  });
  it("entrega: exige contrato activo", async () => {
    const w = mundo();
    const id = await enEvaluacion(w);
    await w.repo.decidir(persona, id, "aprobado");
    expect(await codigo(w.repo.marcarEntregado(persona, id))).toBe("datos_invalidos");
    const r = await w.repo.convertirAContrato(persona, id, { renta: 1, deposito: 0, diaPago: 1, fechaInicio: "2026-05-01", fechaFin: "2027-05-01" });
    expect(await codigo(w.repo.marcarEntregado(persona, id))).toBe("datos_invalidos"); // contrato en borrador
    w.contratos.find((c) => c._id === r.contratoId)!.estado = "activo";
    await w.repo.marcarEntregado(persona, id);
    expect(w.aplicantes[0]!.etapa).toBe("entregado");
    expect(w.bitacora.at(-1)).toMatchObject({ tipo: "applicant_delivered", minutos: 5 });
  });
});

describe("colocación · privacidad y Supabase", () => {
  it("los aplicantes solo los ve un administrador", async () => {
    const w = mundo();
    await w.repo.crear(persona, { unidadId: "u1", nombre: "Ana" });
    const o1: Actor = { rol: "propietario", propietarioId: "o1" };
    expect(await w.repo.listar(o1)).toEqual([]);
    expect(await w.repo.obtener(o1, w.aplicantes[0]!._id)).toBeNull();
    expect(await w.repo.listar(admin, { etapa: "documentos" })).toEqual([]);
    expect(await w.repo.listar(admin, { unidadId: "u1" })).toHaveLength(1);
    // Ningún campo de persona protegida existe en el documento.
    expect(Object.keys(w.aplicantes[0]!).join(",")).not.toMatch(/(^|,)edad|civil|hijos|nacionalidad/i);
  });
  it("argumentos de cada RPC y lectura idéntica a Mongo", async () => {
    const w = mundo();
    const id = await enEvaluacion(w);
    await w.repo.decidir(persona, id, "aprobado");
    const d = w.aplicantes[0]!;
    const fila = {
      id: d._id, unidad_id: d.unidadId, etapa: d.etapa, nombre: d.nombre, telefono: d.telefono, email: d.email, renta_propuesta: 10000, ingreso_mensual_declarado: 35000, ingreso_verificado: true,
      empleador: d.empleador, antiguedad_meses: d.antiguedadMeses, buro_resultado: d.buroResultado, referencias: d.referencias, documentos: [], notas: d.notas, decidido_por: d.decididoPor,
      decidido_at: d.decididoEn, decision_motivo: d.decisionMotivo, evaluacion_al_decidir: d.evaluacionAlDecidir, inquilino_id: null, contrato_id: null,
    };
    const llamadas: { n: string; a: Record<string, unknown> }[] = [];
    const sb = {
      rpc: async (n: string, a: Record<string, unknown>) => { llamadas.push({ n, a }); return { data: n === "convert_applicant_to_contract" ? { inquilino_id: "i", contrato_id: "c" } : n === "evaluate_applicant" ? { reglas: [], cumple_todo: true } : "id", error: null }; },
      from: () => { const q = { select: () => q, order: () => q, eq: () => q, maybeSingle: async () => ({ data: fila, error: null }), then: (ok: (x: unknown) => unknown) => ok({ data: [fila], error: null }) }; return q; },
    } as unknown as SupabaseClient;
    const s = repositorioColocacionSupabase(sb);
    await s.fijarColocacion(persona, "u1", true);
    await s.crear(persona, { unidadId: "u1", nombre: "Ana", rentaPropuesta: 5 });
    await s.actualizar(persona, "a", { notas: "x" }); await s.moverEtapa(persona, "a", "documentos");
    await s.agregarDocumento(persona, "a", { tipo: "otro", path: "p" }); await s.quitarDocumento(persona, "a", "p");
    await s.decidir(persona, "a", "rechazado", "m");
    expect(await s.convertirAContrato(persona, "a", { renta: 1, deposito: 2, diaPago: 3, fechaInicio: "2026-05-01", fechaFin: "2027-05-01" })).toEqual({ inquilinoId: "i", contratoId: "c" });
    await s.marcarEntregado(persona, "a");
    expect((await s.evaluar(admin, "a")).cumpleTodo).toBe(true);
    expect(llamadas.map((l) => l.n)).toEqual(["set_unit_placement", "create_applicant", "update_applicant", "set_applicant_stage", "add_applicant_document", "remove_applicant_document", "decide_applicant", "convert_applicant_to_contract", "mark_applicant_delivered", "evaluate_applicant"]);
    expect(llamadas[0]!.a).toMatchObject({ p_unidad: "u1", p_activa: true, p_actor_id: "u-1" });
    expect(llamadas[7]!.a).toMatchObject({ p_renta: 1, p_deposito: 2, p_dia_pago: 3, p_fecha_inicio: "2026-05-01" });
    expect(huella(await s.obtener(admin, d._id))).toBe(huella(await w.repo.obtener(admin, d._id)));
    expect(huella(await s.listar(admin))).toBe(huella(await w.repo.listar(admin)));
  });
});
