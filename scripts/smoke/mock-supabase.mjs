// Supabase simulado MÍNIMO para pruebas de humo (NO es Supabase): Auth + PostgREST en memoria + Storage.
// Imita lo que usa la app: filtros eq/ilike, embeds (to-one / to-many / count), FK y únicos básicos,
// Prefer: return=representation, Accept: object+json, HEAD count, storage upload/remove/sign y admin de Auth.
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";

export const MARIA = "a1000000-0000-4000-8000-0000000000a1";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

// ---------- Auth ----------
const USERS = {
  "admin@demo.anzu.test": { id: "u-admin", pass: "demo-anzu-2026" },
  "maria.garza@demo.anzu.test": { id: "u-maria", pass: "demo-anzu-2026" },
  "huerfano@demo.anzu.test": { id: "u-orfan", pass: "demo-anzu-2026" },
  "permiso@demo.anzu.test": { id: "u-permiso", pass: "demo-anzu-2026" }, // su lectura de profiles falla (como sin permisos / API no expuesta)
};
const db = {
  profiles: [
    { id: "u-admin", rol: "admin", propietario_id: null, nombre: "Operador" },
    { id: "u-maria", rol: "propietario", propietario_id: MARIA, nombre: "María Garza" },
  ],
  propietarios: [], propiedades: [], unidades: [], inquilinos: [], contratos: [], cargos: [], pagos: [], gastos: [], incidencias: [], liquidaciones: [], recordatorios_log: [], pagos_pendientes: [], eventos_pago: [], aprobaciones_gasto: [], outbound_messages: [], applicants: [],
  configuracion: [{ id: 1, comision_default_pct: 5, dias_gracia: 3, dias_aviso_previo: 3, datos_pago: null, umbral_aprobacion_gasto: 2000, dia_liquidacion: 20,
    colocacion_ingreso_multiplo: 3, colocacion_buro_sin_graves: true, colocacion_min_referencias: 2, colocacion_antiguedad_min_meses: 6 }],
};
const storage = new Set();

// ---------- PostgREST ----------
const singular = (t) => (t.endsWith("es") && t !== "profiles" ? t.slice(0, -2) : t.replace(/s$/, ""));
const fk = (t) => `${singular(t)}_id`;
const HIJOS = { propietarios: ["propiedades", "profiles"], propiedades: ["unidades"], unidades: ["contratos", "gastos", "incidencias"], inquilinos: ["contratos"], contratos: ["cargos"], cargos: ["pagos"] };

function partirTop(s) {
  const out = []; let d = 0, cur = "";
  for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur); cur = ""; } else cur += ch; }
  if (cur) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
function proyectar(tabla, fila, select) {
  if (!select || select === "*") return { ...fila };
  const out = {};
  for (const item of partirTop(select)) {
    const m = item.match(/^(\w+)\((.*)\)$/s);
    if (!m) { out[item] = fila[item]; continue; }
    const [, rel, inner] = m;
    if (fila[fk(rel)] !== undefined) { // to-one
      const padre = (db[rel] ?? []).find((r) => r.id === fila[fk(rel)]);
      out[rel] = padre ? proyectar(rel, padre, inner) : null;
    } else { // to-many
      const hijos = (db[rel] ?? []).filter((r) => r[fk(tabla)] === fila.id);
      out[rel] = inner.trim() === "count" ? [{ count: hijos.length }] : hijos.map((h) => proyectar(rel, h, inner));
    }
  }
  return out;
}
function comparar(x, val) {
  const a = typeof x === "number" ? x : Number.isNaN(Number(x)) || x === null || /\D-|-/.test(String(x)) ? String(x) : Number(x);
  const b = typeof a === "number" ? Number(val) : val;
  return a < b ? -1 : a > b ? 1 : 0;
}
function filtrar(tabla, params, base) {
  let rows = base ?? db[tabla] ?? [];
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "columns"].includes(k)) continue;
    const m = v.match(/^(eq|neq|gt|gte|lt|lte|ilike|in|is)\.(.*)$/s);
    if (!m) continue;
    const [, op, val] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return String(x) === val;
      if (op === "neq") return String(x) !== val;
      if (op === "in") return val.replace(/^\(|\)$/g, "").split(",").map((t) => t.replace(/^"|"$/g, "")).includes(String(x));
      if (op === "is") return val === "null" ? x == null : x != null;
      if (op === "gt") return x != null && comparar(x, val) > 0;
      if (op === "gte") return x != null && comparar(x, val) >= 0;
      if (op === "lt") return x != null && comparar(x, val) < 0;
      if (op === "lte") return x != null && comparar(x, val) <= 0;
      return String(x ?? "").toLowerCase().includes(val.replaceAll("%", "").toLowerCase());
    });
  }
  const orden = params.get("order");
  if (orden) {
    const claves = orden.split(",").map((o) => o.split("."));
    rows = [...rows].sort((a, b) => { for (const [c, dir] of claves) { const r = String(a[c] ?? "").localeCompare(String(b[c] ?? ""), "es", { numeric: true }); if (r) return r * (dir === "desc" ? -1 : 1); } return 0; });
  }
  const lim = Number(params.get("limit")); if (lim > 0) rows = rows.slice(0, lim);
  return rows;
}
const dueno = (unidadId) => { const u = db.unidades.find((x) => x.id === unidadId); const pr = u && db.propiedades.find((x) => x.id === u.propiedad_id); return { u, pr }; };
const VISTAS = {
  v_pagos_liquidables: () => db.pagos.map((p) => {
    const ca = db.cargos.find((x) => x.id === p.cargo_id); const co = ca && db.contratos.find((x) => x.id === ca.contrato_id); const { u, pr } = dueno(co?.unidad_id);
    return { pago_id: p.id, fecha: p.fecha, monto: p.monto, metodo: p.metodo, comprobante_path: p.comprobante_path ?? null, liquidacion_id: p.liquidacion_id ?? null,
      propietario_id: pr?.propietario_id, propiedad: pr?.nombre, unidad: u?.identificador, unidad_id: u?.id, periodo_cargo: ca?.periodo, contrato_id: co?.id };
  }),
  v_gastos_liquidables: () => db.gastos.map((g) => {
    const { u, pr } = dueno(g.unidad_id);
    return { gasto_id: g.id, fecha: g.fecha, concepto: g.concepto, categoria: g.categoria, monto: g.monto, proveedor: g.proveedor ?? null, comprobante_path: g.comprobante_path ?? null,
      cobrar_a_propietario: g.cobrar_a_propietario, liquidacion_id: g.liquidacion_id ?? null, propietario_id: pr?.propietario_id, propiedad: pr?.nombre, unidad: u?.identificador, unidad_id: u?.id, aprobacion: g.aprobacion ?? "no_requerida" };
  }),
};
VISTAS.portal_contratos = () => db.contratos.map((c) => ({
  id: c.id, unidad_id: c.unidad_id, estado: c.estado, renta_mensual: c.renta_mensual, deposito: c.deposito, dia_pago: c.dia_pago,
  fecha_inicio: c.fecha_inicio, fecha_fin: c.fecha_fin, archivo_pdf: c.archivo_pdf ?? null, inquilino_nombre: db.inquilinos.find((i) => i.id === c.inquilino_id)?.nombre,
}));
// --- RLS emulada: un propietario solo ve lo suyo (lo real lo prueban las pruebas SQL; aquí valida que la app no dependa de ver de más)
const propietarioDe = (req) => { const e = userOf(req); if (!e) return null; const pf = db.profiles.find((x) => x.id === e[1].id); return pf?.rol === "propietario" ? pf.propietario_id : null; };
function unidadesDe(propId) { const ps = db.propiedades.filter((p) => p.propietario_id === propId).map((p) => p.id); return db.unidades.filter((u) => ps.includes(u.propiedad_id)).map((u) => u.id); }
function rlsProp(tabla, propId) {
  const us = unidadesDe(propId);
  const cs = db.contratos.filter((c) => us.includes(c.unidad_id)).map((c) => c.id);
  const ks = db.cargos.filter((c) => cs.includes(c.contrato_id)).map((c) => c.id);
  switch (tabla) {
    case "propietarios": return db.propietarios.filter((p) => p.id === propId);
    case "propiedades": return db.propiedades.filter((p) => p.propietario_id === propId);
    case "unidades": return db.unidades.filter((u) => us.includes(u.id));
    case "contratos": return db.contratos.filter((c) => cs.includes(c.id));
    case "cargos": return db.cargos.filter((c) => ks.includes(c.id));
    case "pagos": return db.pagos.filter((p) => ks.includes(p.cargo_id));
    case "gastos": case "incidencias": return db[tabla].filter((x) => us.includes(x.unidad_id));
    case "liquidaciones": return db.liquidaciones.filter((l) => l.propietario_id === propId && l.estado === "pagada");
    case "profiles": return db.profiles.filter((x) => x.propietario_id === propId);
    default: return []; // inquilinos, configuracion…: sin política de propietario
  }
}
const vistaVisible = (vista, r, propId) => (vista === "portal_contratos" ? unidadesDe(propId).includes(r.unidad_id) : r.propietario_id === propId);
const puedeLeerArchivo = (propId, bucket, ruta) => { // política de Storage de la migración 7
  const [unidad, tipo] = ruta.split("/");
  return unidadesDe(propId).includes(unidad) && (bucket === "incidencias" || (bucket === "comprobantes" && tipo === "gastos"));
};
const sumaMov = (vista, propId, fin, soloCobrable) => VISTAS[vista]().filter((r) => r.propietario_id === propId && r.fecha < fin && !r.liquidacion_id && (!soloCobrable || (r.cobrar_a_propietario && (r.aprobacion ?? "no_requerida") !== "pendiente_aprobacion_propietario" && r.aprobacion !== "rechazado"))).reduce((s, r) => s + Number(r.monto), 0);
const sumarMes = (iso) => { const [y, m] = iso.split("-").map(Number); return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`; };
function marcarPagada({ p_id, p_fecha, p_monto_transferido, p_referencia }, usuario) { // imita public.marcar_liquidacion_pagada
  const l = db.liquidaciones.find((x) => x.id === p_id);
  if (!l) return err("23514", "La liquidación no existe");
  if (l.estado === "pagada") return err("23514", "La liquidación ya está pagada");
  if (!p_fecha || p_fecha > hoyMx()) return err("23514", "La fecha de pago de la liquidación no puede ser futura");
  const debe = Math.max(Number(l.neto), 0); const monto = p_monto_transferido ?? debe; const ref = (p_referencia ?? "").trim() || null;
  if (monto !== debe) return err("23514", `El monto transferido (${monto}) no coincide con el neto de la liquidación (${debe})`);
  if (debe > 0 && !ref) return err("23514", "Indica la referencia de la transferencia (clave de rastreo o folio)");
  const previo = db.liquidaciones.filter((x) => x.propietario_id === l.propietario_id && x.estado === "borrador" && x.periodo < l.periodo).sort((a, b) => a.periodo.localeCompare(b.periodo))[0];
  if (previo) return err("23514", `Cierra primero la liquidación pendiente de ${previo.periodo.slice(0, 7)}`);
  const fin = sumarMes(l.periodo);
  if (Math.abs(sumaMov("v_pagos_liquidables", l.propietario_id, fin) - Number(l.rentas_cobradas)) > 1e-9 || Math.abs(sumaMov("v_gastos_liquidables", l.propietario_id, fin, true) - Number(l.gastos)) > 1e-9)
    return err("23514", "La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada");
  VISTAS.v_pagos_liquidables().filter((r) => r.propietario_id === l.propietario_id && r.fecha < fin && !r.liquidacion_id).forEach((r) => (db.pagos.find((x) => x.id === r.pago_id).liquidacion_id = l.id));
  VISTAS.v_gastos_liquidables().filter((r) => r.propietario_id === l.propietario_id && r.fecha < fin && !r.liquidacion_id && r.cobrar_a_propietario && ["no_requerida", "aprobado"].includes(r.aprobacion)).forEach((r) => (db.gastos.find((x) => x.id === r.gasto_id).liquidacion_id = l.id));
  Object.assign(l, { estado: "pagada", fecha_pago: p_fecha, pagada_por: usuario, monto_transferido: monto, referencia_pago: ref });
  return null;
}
const err = (code, message) => ({ code, message, details: null, hint: null });
function validarInsert(tabla, fila) {
  if (tabla === "unidades" && db.unidades.some((u) => u.propiedad_id === fila.propiedad_id && u.identificador === fila.identificador))
    return err("23505", 'duplicate key value violates unique constraint "unidades_propiedad_id_identificador_key"');
  if (tabla === "liquidaciones" && db.liquidaciones.some((l) => l.propietario_id === fila.propietario_id && l.periodo === fila.periodo && l.id !== fila.id))
    return err("23505", 'duplicate key value violates unique constraint "liquidaciones_propietario_id_periodo_key"');
  if (tabla === "contratos" && fila.estado === "activo" && db.contratos.some((c) => c.unidad_id === fila.unidad_id && c.estado === "activo" && c.id !== fila.id))
    return err("23505", 'duplicate key value violates unique constraint "contratos_unidad_activo_uniq"');
  for (const col of ["propietario_id", "propiedad_id", "unidad_id", "inquilino_id", "contrato_id", "cargo_id"]) {
    const padre = { propietario_id: "propietarios", propiedad_id: "propiedades", unidad_id: "unidades", inquilino_id: "inquilinos", contrato_id: "contratos", cargo_id: "cargos" }[col];
    if (fila[col] && !db[padre].some((r) => r.id === fila[col])) return err("23503", `insert or update on table "${tabla}" violates foreign key constraint`);
  }
  return null;
}
const hoyMx = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(new Date());
const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
function calcEstado(monto, pagado, vence, gracia, hoy) {
  if (pagado >= monto) return "pagado";
  if (dias(vence, hoy) > gracia) return "vencido";
  return pagado > 0 ? "parcial" : "pendiente";
}
const pagadoDe = (cargoId, excluir) => db.pagos.filter((p) => p.cargo_id === cargoId && p.id !== excluir).reduce((s, p) => s + Number(p.monto), 0);
function recalcCargo(cargoId) {
  const c = db.cargos.find((x) => x.id === cargoId); if (!c) return;
  c.estado = calcEstado(Number(c.monto), pagadoDe(cargoId), c.vence, db.configuracion[0].dias_gracia, hoyMx());
}
function reglasEspeciales(tabla, fila, esNueva) { // triggers de las migraciones 5 y afines
  if (tabla === "propietarios") { // imita trg_propietario_comision (migración 18)
    fila.tipo_comision ??= "porcentaje";
    if (fila.comision_valor == null) fila.comision_valor = fila.comision_pct;
    if (fila.tipo_comision !== "porcentaje_con_tope") fila.comision_tope = null;
    fila.comision_colocacion ??= 0;
    fila.comision_pct = fila.tipo_comision === "fija" ? 0 : Math.min(Number(fila.comision_valor), 100);
  }
  if (tabla === "pagos") {
    const c = db.cargos.find((x) => x.id === fila.cargo_id);
    if (c && pagadoDe(fila.cargo_id, fila.id) + Number(fila.monto) > Number(c.monto) + 1e-9)
      return err("23514", `El pago excede el saldo del cargo (saldo disponible: ${(Number(c.monto) - pagadoDe(fila.cargo_id, fila.id)).toFixed(2)})`);
  }
  if (tabla === "incidencias") {
    if (esNueva) { fila.estado ??= "abierta"; fila.fecha ??= hoyMx(); fila.fotos ??= []; }
    fila.resuelta_en = ["resuelta", "cerrada"].includes(fila.estado) ? fila.resuelta_en ?? hoyMx() : null;
  }
  if (tabla === "liquidaciones") {
    const n = Number(fila.rentas_cobradas) - Number(fila.comision) - Number(fila.gastos) + Number(fila.saldo_anterior ?? 0);
    if (Math.abs(n - Number(fila.neto)) > 0.005) return err("23514", "new row violates check constraint (neto)");
    if (!esNueva && fila.estado === "pagada" && fila._previo === "pagada") return err("23514", "Una liquidación pagada no se puede modificar ni eliminar");
    fila.saldo_anterior ??= 0; fila.estado ??= "borrador";
  }
  if (tabla === "cargos" && esNueva) fila.estado = calcEstado(Number(fila.monto), 0, fila.vence, db.configuracion[0].dias_gracia, hoyMx());
  return null;
}
function sincronizarUnidad(unidadId) { // imita la migración 4
  const u = db.unidades.find((x) => x.id === unidadId); if (!u) return;
  if (db.contratos.some((c) => c.unidad_id === unidadId && c.estado === "activo")) u.estado = "rentada";
  else if (u.estado === "rentada") u.estado = "vacia";
}
function hayHijos(tabla, fila) {
  return (HIJOS[tabla] ?? []).some((h) => (db[h] ?? []).some((r) => r[fk(tabla)] === fila.id));
}

// ---------- Funciones de Postgres (Fase 1): equivalentes SIMULADOS de supabase/migrations/…013 ----------
// La fuente de verdad es el SQL (probado en supabase/tests/funciones.sql). Estas copias solo permiten ejercitar la UI.
db.action_log = [];
const PROTEGIDAS = new Set(["pagos", "cargos", "gastos", "incidencias", "liquidaciones", "recordatorios_log", "action_log", "pagos_pendientes", "eventos_pago", "aprobaciones_gasto", "outbound_messages", "applicants"]);
const MINUTOS = { charges_generated: 5, charge_created: 0, charge_updated: 2, charge_deleted: 1, charge_states_updated: 0, payment_registered: 3, payment_deleted: 2,
  expense_registered: 4, expense_updated: 2, expense_deleted: 1, incident_created: 5, incident_updated: 2, incident_deleted: 1,
  clabe_assigned: 2, payment_unmatched: 0, payment_proof_submitted: 2, payment_proof_confirmed: 2, payment_proof_rejected: 1, pending_payment_assigned: 2, pending_payment_discarded: 1,
  message_queued: 1, message_approved: 0.5, message_discarded: 0.5, message_sent: 0, message_failed: 0, message_retry: 0.5, expense_approval_requested: 2, expense_approved: 1, expense_rejected: 1, settlement_generated: 10, settlement_draft_deleted: 1, settlement_paid: 6, reminder_marked_sent: 1, reminder_unmarked: 0 };
const SOLO_SISTEMA_PUEDE = new Set(["generate_charges", "create_incident", "actualizar_estados_cargos", "assign_clabe", "mark_charge_paid", "receive_payment_webhook", "generate_settlement", "get_expense_approval", "decide_expense_approval", "queue_message", "list_overdue_charges", "begin_message_send", "mark_message_sent", "mark_message_failed"]);
function normTel(t) { const d = String(t ?? "").replace(/\D/g, ""); if (d.length === 10) return "52" + d; if (d.length === 12 && d.startsWith("52")) return d; if (d.length === 13 && d.startsWith("521")) return "52" + d.slice(3); if (d.length >= 11 && d.length <= 15 && !d.startsWith("52")) return d; return null; }
const SOLO_SERVICE = new Set(["get_expense_approval", "decide_expense_approval", "begin_message_send", "mark_message_sent", "mark_message_failed"]); // solo service_role (la app en el servidor)
const P0 = (m) => err("P0001", m);
const CV = (m) => err("23514", m);
const sumarDiasIso = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

/** Quién llama: persona admin (JWT), sistema (llave de servicio) o preparación de pruebas (sin Authorization). null = sin permiso. */
function actorDe(req, nombre, etiqueta) {
  const e = userOf(req);
  if (e) { if (SOLO_SERVICE.has(nombre)) return null; const pf = db.profiles.find((x) => x.id === e[1].id); return pf?.rol === "admin" ? { tipo: "human", id: pf.id } : null; }
  if (req.headers.authorization) return SOLO_SISTEMA_PUEDE.has(nombre) ? { tipo: "agent", id: `system:${etiqueta || "app"}` } : null;
  return { tipo: "human", id: "db:postgres" };
}
function logAccion(a, tipo, unidad, contrato, payload, args) {
  db.action_log.push({ id: randomUUID(), unit_id: unidad ?? null, contract_id: contrato ?? null, actor_type: a.tipo, actor_id: a.id, action_type: tipo,
    minutes: args?.p_minutes ?? MINUTOS[tipo] ?? 0, approved_by: null, payload, created_at: new Date().toISOString() });
}
const infoCargo = (id) => { const ca = db.cargos.find((x) => x.id === id); const co = ca && db.contratos.find((x) => x.id === ca.contrato_id); return ca && co ? { ca, co } : null; };
const actorUuid = (a) => (/^[0-9a-f-]{36}$/.test(a.id) ? a.id : null);

function evaluar(f) { // misma lógica que calcular_evaluacion (SQL)
  const c = db.configuracion[0]; const reglas = [];
  const m = Number(c.colocacion_ingreso_multiplo); const renta = f.renta_propuesta == null ? null : Number(f.renta_propuesta);
  const ing = f.ingreso_mensual_declarado == null ? null : Number(f.ingreso_mensual_declarado);
  let cumple = true, det = "Regla desactivada";
  if (m > 0) { if (renta == null) { cumple = false; det = "Falta capturar la renta propuesta"; } else if (ing == null) { cumple = false; det = "Falta capturar el ingreso mensual"; } else { cumple = ing >= m * renta; det = `Ingreso ${ing} vs. ${m * renta} requeridos`; } }
  reglas.push({ clave: "ingreso", regla: "Ingreso suficiente", requisito: `Ingreso mensual ≥ ${m}× la renta`, activa: m > 0, cumple, detalle: det });
  cumple = true; det = "Regla desactivada";
  if (c.colocacion_buro_sin_graves) { if (!f.buro_resultado) { cumple = false; det = "Falta el resultado de buró"; } else { cumple = f.buro_resultado !== "atrasos_graves"; det = f.buro_resultado; } }
  reglas.push({ clave: "buro", regla: "Buró sin atrasos graves", requisito: "Sin atrasos graves en buró", activa: !!c.colocacion_buro_sin_graves, cumple, detalle: det });
  const n = (f.referencias ?? []).filter((r) => String(r.nombre ?? "").trim() && String(r.telefono ?? "").trim()).length; const minr = Number(c.colocacion_min_referencias);
  reglas.push({ clave: "referencias", regla: "Referencias", requisito: `Al menos ${minr} referencias completas`, activa: minr > 0, cumple: n >= minr, detalle: minr > 0 ? `${n} referencia(s) completa(s)` : "Regla desactivada" });
  const mina = Number(c.colocacion_antiguedad_min_meses); cumple = true; det = "Regla desactivada";
  if (mina > 0) { if (f.antiguedad_meses == null) { cumple = false; det = "Falta la antigüedad laboral"; } else { cumple = Number(f.antiguedad_meses) >= mina; det = `${f.antiguedad_meses} mes(es) en el empleo actual`; } }
  reglas.push({ clave: "antiguedad", regla: "Antigüedad laboral", requisito: `Al menos ${mina} meses`, activa: mina > 0, cumple, detalle: det });
  return { reglas, cumple_todo: reglas.every((r) => r.cumple) };
}

const RPC = {
  // ---------- Fase 5: colocación (copias simuladas de la migración 17; la fuente de verdad es el SQL) ----------
  set_unit_placement(q, a) {
    const u = db.unidades.find((x) => x.id === q.p_unidad); if (!u) return { error: P0("La unidad no existe") };
    if (q.p_activa) {
      if (u.estado === "en_colocacion") return { data: null };
      if (u.estado !== "vacia") return { error: P0("Solo una unidad vacía puede pasar a colocación") };
      u.estado = "en_colocacion"; logAccion(a, "placement_started", u.id, null, {}, q);
    } else {
      if (u.estado !== "en_colocacion") return { data: null };
      if (db.applicants.some((x) => x.unidad_id === u.id && x.etapa === "contrato")) return { error: P0("Hay un aplicante con contrato en curso; ciérralo antes de terminar la colocación") };
      u.estado = "vacia"; logAccion(a, "placement_stopped", u.id, null, {}, q);
    }
    return { data: null };
  },
  create_applicant(q, a) {
    const u = db.unidades.find((x) => x.id === q.p_unidad); if (!u) return { error: P0("La unidad no existe") };
    if (!["vacia", "en_colocacion"].includes(u.estado)) return { error: P0("Solo se registran aplicantes en unidades vacías o en colocación") };
    if (!String(q.p_nombre ?? "").trim()) return { error: P0("Falta el nombre del aplicante") };
    if (u.estado === "vacia") { u.estado = "en_colocacion"; logAccion(a, "placement_started", u.id, null, {}, q); }
    const f = { id: randomUUID(), unidad_id: u.id, etapa: "prospecto", nombre: q.p_nombre.trim(), telefono: q.p_telefono ?? null, email: q.p_email ? String(q.p_email).toLowerCase() : null,
      renta_propuesta: q.p_renta_propuesta ?? null, ingreso_mensual_declarado: null, ingreso_verificado: false, empleador: null, antiguedad_meses: null, buro_resultado: null,
      referencias: [], documentos: [], notas: null, decidido_por: null, decidido_at: null, decision_motivo: null, evaluacion_al_decidir: null, inquilino_id: null, contrato_id: null, created_at: new Date().toISOString() };
    db.applicants.push(f); logAccion(a, "applicant_created", u.id, null, { applicant_id: f.id }, q); return { data: f.id };
  },
  update_applicant(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    const PERM = ["nombre", "telefono", "email", "renta_propuesta", "ingreso_mensual_declarado", "ingreso_verificado", "empleador", "antiguedad_meses", "buro_resultado", "referencias", "notas"];
    for (const k of Object.keys(q.p_datos ?? {})) if (!PERM.includes(k)) return { error: P0(`El campo ${k} no se puede capturar`) };
    if (!["prospecto", "documentos", "evaluacion"].includes(f.etapa)) return { error: P0("El aplicante ya tiene una decisión; sus datos no se pueden cambiar") };
    Object.assign(f, q.p_datos); logAccion(a, "applicant_updated", f.unidad_id, null, { applicant_id: f.id }, q); return { data: null };
  },
  set_applicant_stage(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    if (!["prospecto", "documentos", "evaluacion"].includes(q.p_etapa)) return { error: P0("La etapa solo puede ser prospecto, documentos o evaluación; aprobar o rechazar es una decisión") };
    if (!["prospecto", "documentos", "evaluacion"].includes(f.etapa)) return { error: P0("El aplicante ya tiene una decisión") };
    const de = f.etapa; f.etapa = q.p_etapa; logAccion(a, "applicant_stage_changed", f.unidad_id, null, { applicant_id: f.id, de, a: q.p_etapa }, q); return { data: null };
  },
  add_applicant_document(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    if (!String(q.p_path ?? "").startsWith(`aplicantes/${f.id}/`)) return { error: P0("La ruta del archivo no corresponde a este aplicante") };
    f.documentos.push({ tipo: q.p_tipo, path: q.p_path, nombre: q.p_nombre ?? "archivo", subido_at: new Date().toISOString() });
    logAccion(a, "applicant_document_added", f.unidad_id, null, { applicant_id: f.id, tipo: q.p_tipo }, q); return { data: null };
  },
  remove_applicant_document(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe" ) };
    const d = f.documentos.find((x) => x.path === q.p_path); if (!d) return { data: null };
    f.documentos = f.documentos.filter((x) => x.path !== q.p_path); logAccion(a, "applicant_document_removed", f.unidad_id, null, { applicant_id: f.id }, q); return { data: q.p_path };
  },
  evaluate_applicant(q) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    return { data: evaluar(f) };
  },
  decide_applicant(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    if (!["aprobado", "rechazado"].includes(q.p_decision)) return { error: P0("La decisión debe ser aprobado o rechazado") };
    if (f.etapa !== "evaluacion") return { error: P0("El aplicante debe estar en la etapa de evaluación para decidir") };
    const ev = evaluar(f); const motivo = String(q.p_motivo ?? "").trim().slice(0, 500) || null;
    if (q.p_decision === "rechazado" && !motivo) return { error: P0("Indica el motivo del rechazo") };
    if (q.p_decision === "aprobado" && !ev.cumple_todo && !motivo) return { error: P0("El aplicante no cumple todas las reglas; escribe por qué se aprueba de todos modos") };
    Object.assign(f, { etapa: q.p_decision, decidido_por: a.id, decidido_at: new Date().toISOString(), decision_motivo: motivo, evaluacion_al_decidir: ev });
    logAccion(a, q.p_decision === "aprobado" ? "applicant_approved" : "applicant_rejected", f.unidad_id, null, { applicant_id: f.id, motivo, cumple_todo: ev.cumple_todo, reglas: ev.reglas }, q);
    db.action_log.at(-1).approved_by = a.id; return { data: null };
  },
  convert_applicant_to_contract(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    if (f.etapa !== "aprobado") return { error: P0("Solo un aplicante aprobado puede pasar a contrato") };
    if (!(q.p_renta > 0)) return { error: P0("La renta debe ser mayor a cero") };
    if (!(q.p_dia_pago >= 1 && q.p_dia_pago <= 28)) return { error: P0("El día de pago debe estar entre 1 y 28") };
    if (!q.p_fecha_inicio || !q.p_fecha_fin || q.p_fecha_fin <= q.p_fecha_inicio) return { error: P0("La fecha de fin debe ser posterior a la de inicio") };
    const inq = { id: randomUUID(), nombre: f.nombre, telefono: f.telefono, email: f.email, aval_texto: null, aval_archivo: null, ingreso_mensual_declarado: f.ingreso_mensual_declarado,
      ingreso_verificado: f.ingreso_verificado, empleador: f.empleador, antiguedad_meses: f.antiguedad_meses, buro_resultado: f.buro_resultado, referencias: f.referencias, created_at: new Date().toISOString() };
    db.inquilinos.push(inq);
    const con = { id: randomUUID(), unidad_id: f.unidad_id, inquilino_id: inq.id, renta_mensual: q.p_renta, deposito: q.p_deposito, dia_pago: q.p_dia_pago, fecha_inicio: q.p_fecha_inicio,
      fecha_fin: q.p_fecha_fin, estado: "borrador", archivo_pdf: null, tiene_garantia: false, garantia_pct: null, garantia_tope_meses: null, clabe_referencia: null, created_at: new Date().toISOString() };
    db.contratos.push(con);
    Object.assign(f, { etapa: "contrato", inquilino_id: inq.id, contrato_id: con.id });
    logAccion(a, "applicant_converted", f.unidad_id, con.id, { applicant_id: f.id, inquilino_id: inq.id, contrato_id: con.id }, q);
    return { data: { inquilino_id: inq.id, contrato_id: con.id } };
  },
  mark_applicant_delivered(q, a) {
    const f = db.applicants.find((x) => x.id === q.p_id); if (!f) return { error: P0("El aplicante no existe") };
    if (f.etapa !== "contrato") return { error: P0("Solo se entrega la unidad a un aplicante con contrato") };
    if (!db.contratos.some((c) => c.id === f.contrato_id && c.estado === "activo")) return { error: P0("Activa el contrato antes de registrar la entrega") };
    f.etapa = "entregado"; logAccion(a, "applicant_delivered", f.unidad_id, f.contrato_id, { applicant_id: f.id }, q); return { data: null };
  },
  generate_charges(q, a) {
    const p = q.p_periodo;
    if (!p || p.slice(8, 10) !== "01") return { error: P0("El periodo debe ser el primer día del mes") };
    if (p > hoyMx().slice(0, 8) + "01") return { error: P0("No se generan cargos de meses futuros") };
    let creados = 0, ya = 0, omit = 0; const ids = [];
    for (const c of [...db.contratos].filter((x) => x.estado === "activo").sort((x, y) => x.id.localeCompare(y.id))) {
      if (db.cargos.some((x) => x.contrato_id === c.id && x.periodo === p)) { ya++; continue; }
      const vence = sumarDiasIso(p, c.dia_pago - 1);
      if (vence < c.fecha_inicio || vence > c.fecha_fin) { omit++; continue; }
      const fila = { id: randomUUID(), created_at: new Date().toISOString(), contrato_id: c.id, periodo: p, monto: c.renta_mensual, vence, recordatorios_enviados: 0 };
      reglasEspeciales("cargos", fila, true); db.cargos.push(fila); creados++; ids.push(c.id);
      logAccion(a, "charge_created", c.unidad_id, c.id, { cargo_id: fila.id, periodo: p, monto: c.renta_mensual, vence }, { p_minutes: 0 });
    }
    if (creados > 0) logAccion(a, "charges_generated", null, null, { periodo: p, creados, ya_existian: ya, omitidos: omit, contratos: ids }, q);
    return { data: { periodo: p, creados, ya_existian: ya, omitidos: omit } };
  },
  update_charge(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_vence) return { error: P0("Indica la fecha de vencimiento") };
    const pagado = pagadoDe(i.ca.id);
    if (q.p_monto < pagado) return { error: P0(`Ya se pagó más que eso: el monto no puede ser menor a $${pagado.toLocaleString("en-US", { minimumFractionDigits: 2 })}`) };
    const antes = { monto: i.ca.monto, vence: i.ca.vence };
    i.ca.monto = q.p_monto; i.ca.vence = q.p_vence; recalcCargo(i.ca.id);
    logAccion(a, "charge_updated", i.co.unidad_id, i.co.id, { cargo_id: i.ca.id, monto_antes: antes.monto, monto_despues: q.p_monto, vence_antes: antes.vence, vence_despues: q.p_vence }, q);
    return { data: null };
  },
  delete_charge(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    if (db.pagos.some((p) => p.cargo_id === i.ca.id)) return { error: P0("Este cargo ya tiene pagos y no se puede eliminar. Quita primero los pagos.") };
    db.recordatorios_log = db.recordatorios_log.filter((r) => r.cargo_id !== i.ca.id);
    db.cargos = db.cargos.filter((c) => c.id !== i.ca.id);
    logAccion(a, "charge_deleted", i.co.unidad_id, i.co.id, { cargo_id: i.ca.id, periodo: i.ca.periodo, monto: i.ca.monto }, q);
    return { data: null };
  },
  register_payment(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_fecha || q.p_fecha > hoyMx()) return { error: P0("La fecha del pago no puede ser futura") };
    if (!q.p_metodo) return { error: P0("Selecciona el método de pago") };
    if (!["spei", "efectivo", "deposito", "otro"].includes(q.p_metodo)) return { error: err("22P02", `invalid input value for enum metodo_pago: "${q.p_metodo}"`) };
    const fila = { id: randomUUID(), created_at: new Date().toISOString(), cargo_id: i.ca.id, monto: q.p_monto, fecha: q.p_fecha, metodo: q.p_metodo, comprobante_path: q.p_comprobante_path ?? null, registrado_por: actorUuid(a) };
    const e = reglasEspeciales("pagos", fila, true); if (e) return { error: e };
    db.pagos.push(fila); recalcCargo(i.ca.id);
    logAccion(a, "payment_registered", i.co.unidad_id, i.co.id, { pago_id: fila.id, cargo_id: i.ca.id, monto: q.p_monto, fecha: q.p_fecha, metodo: q.p_metodo, con_comprobante: q.p_comprobante_path != null }, q);
    return { data: fila.id };
  },
  delete_payment(q, a) {
    const p = db.pagos.find((x) => x.id === q.p_pago_id); if (!p) return { error: P0("El pago no existe") };
    const i = infoCargo(p.cargo_id);
    if (p.liquidacion_id) return { error: CV("El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar") };
    db.pagos = db.pagos.filter((x) => x.id !== p.id); recalcCargo(p.cargo_id);
    logAccion(a, "payment_deleted", i?.co.unidad_id, i?.co.id, { pago_id: p.id, cargo_id: p.cargo_id, monto: p.monto, metodo: p.metodo }, q);
    return { data: null };
  },
  register_expense(q, a) {
    if (!db.unidades.some((u) => u.id === q.p_unidad_id)) return { error: P0("La unidad no existe") };
    if (!q.p_concepto?.trim()) return { error: P0("Describe el gasto") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_fecha || q.p_fecha > hoyMx()) return { error: P0("La fecha del gasto no puede ser futura") };
    const fila = { id: randomUUID(), created_at: new Date().toISOString(), unidad_id: q.p_unidad_id, concepto: q.p_concepto.trim(), categoria: q.p_categoria, monto: q.p_monto, fecha: q.p_fecha,
      proveedor: q.p_proveedor?.trim() || null, cobrar_a_propietario: q.p_cobrar ?? true, comprobante_path: q.p_comprobante_path ?? null, registrado_por: actorUuid(a),
      aprobacion: (q.p_cobrar ?? true) && q.p_monto > db.configuracion[0].umbral_aprobacion_gasto ? "pendiente_aprobacion_propietario" : "no_requerida" };
    db.gastos.push(fila);
    logAccion(a, "expense_registered", q.p_unidad_id, null, { gasto_id: fila.id, monto: q.p_monto, categoria: q.p_categoria, cobrar_a_propietario: fila.cobrar_a_propietario, con_comprobante: fila.comprobante_path != null }, q);
    return { data: fila.id };
  },
  update_expense(q, a) {
    const g = db.gastos.find((x) => x.id === q.p_gasto_id); if (!g) return { error: P0("El gasto no existe") };
    if (!q.p_concepto?.trim()) return { error: P0("Describe el gasto") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_fecha || q.p_fecha > hoyMx()) return { error: P0("La fecha del gasto no puede ser futura") };
    if (g.liquidacion_id) return { error: CV("El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar") };
    const antes = g.monto;
    const cobra = q.p_cobrar ?? true; const req = cobra && q.p_monto > db.configuracion[0].umbral_aprobacion_gasto;
    const aprob = !req ? "no_requerida" : g.aprobacion === "aprobado" && g.monto === q.p_monto && g.cobrar_a_propietario ? "aprobado" : "pendiente_aprobacion_propietario";
    if (aprob !== (g.aprobacion ?? "no_requerida") || g.monto !== q.p_monto) db.aprobaciones_gasto.filter((t) => t.gasto_id === g.id && !t.usada_en).forEach((t) => Object.assign(t, { usada_en: new Date().toISOString(), decision: "reemplazado" }));
    if (aprob !== (g.aprobacion ?? "no_requerida")) Object.assign(g, { aprobacion_por: null, aprobacion_en: null, aprobacion_nota: null });
    g.aprobacion = aprob;
    Object.assign(g, { concepto: q.p_concepto.trim(), categoria: q.p_categoria, monto: q.p_monto, fecha: q.p_fecha, proveedor: q.p_proveedor?.trim() || null,
      cobrar_a_propietario: q.p_cobrar ?? true, comprobante_path: q.p_comprobante_path ?? g.comprobante_path });
    logAccion(a, "expense_updated", g.unidad_id, null, { gasto_id: g.id, monto_antes: antes, monto_despues: q.p_monto }, q);
    return { data: null };
  },
  delete_expense(q, a) {
    const g = db.gastos.find((x) => x.id === q.p_gasto_id); if (!g) return { error: P0("El gasto no existe") };
    if (g.liquidacion_id) return { error: CV("El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar") };
    db.gastos = db.gastos.filter((x) => x.id !== g.id);
    logAccion(a, "expense_deleted", g.unidad_id, null, { gasto_id: g.id, monto: g.monto, concepto: g.concepto }, q);
    return { data: null };
  },
  create_incident(q, a) {
    if (!db.unidades.some((u) => u.id === q.p_unidad_id)) return { error: P0("La unidad no existe") };
    if (!q.p_descripcion?.trim()) return { error: P0("Describe la incidencia") };
    if (q.p_descripcion.length > 2000) return { error: P0("La descripción es demasiado larga (máximo 2000 caracteres)") };
    if ((q.p_fotos ?? []).length > 10) return { error: P0("Máximo 10 fotos por incidencia") };
    const fila = { id: randomUUID(), created_at: new Date().toISOString(), unidad_id: q.p_unidad_id, descripcion: q.p_descripcion.trim(), prioridad: q.p_prioridad ?? "media", fotos: q.p_fotos ?? [] };
    reglasEspeciales("incidencias", fila, true); db.incidencias.push(fila);
    logAccion(a, "incident_created", q.p_unidad_id, null, { incidencia_id: fila.id, prioridad: fila.prioridad, fotos: fila.fotos.length }, q);
    return { data: fila.id };
  },
  update_incident(q, a) {
    const i = db.incidencias.find((x) => x.id === q.p_incidencia_id); if (!i) return { error: P0("La incidencia no existe") };
    if (!q.p_descripcion?.trim()) return { error: P0("Describe la incidencia") };
    if (!q.p_prioridad || !q.p_estado) return { error: P0("Indica prioridad y estado") };
    if (q.p_fotos && q.p_fotos.length > 10) return { error: P0("Máximo 10 fotos por incidencia") };
    const antes = { estado: i.estado, prioridad: i.prioridad };
    const nueva = { ...i, descripcion: q.p_descripcion.trim(), prioridad: q.p_prioridad, estado: q.p_estado, fotos: q.p_fotos ?? i.fotos };
    reglasEspeciales("incidencias", nueva, false); Object.assign(i, nueva);
    logAccion(a, "incident_updated", i.unidad_id, null, { incidencia_id: i.id, estado_antes: antes.estado, estado_despues: q.p_estado, prioridad_antes: antes.prioridad, prioridad_despues: q.p_prioridad }, q);
    return { data: null };
  },
  delete_incident(q, a) {
    const i = db.incidencias.find((x) => x.id === q.p_incidencia_id); if (!i) return { error: P0("La incidencia no existe") };
    db.incidencias = db.incidencias.filter((x) => x.id !== i.id);
    logAccion(a, "incident_deleted", i.unidad_id, null, { incidencia_id: i.id }, q);
    return { data: null };
  },
  generate_settlement(q, a) { // imita public.generate_settlement
    if (!q.p_periodo || q.p_periodo.slice(8, 10) !== "01") return { error: P0("El periodo debe ser el primer día del mes") };
    if (q.p_periodo > hoyMx().slice(0, 8) + "01") return { error: P0("No se liquidan meses futuros") };
    const o = db.propietarios.find((p) => p.id === q.p_propietario_id); if (!o) return { error: P0("El propietario no existe") };
    let l = db.liquidaciones.find((x) => x.propietario_id === o.id && x.periodo === q.p_periodo);
    if (l?.estado === "pagada") return { error: P0("La liquidación de ese periodo ya está pagada") };
    const abierto = db.liquidaciones.filter((x) => x.propietario_id === o.id && x.estado === "borrador" && x.periodo < q.p_periodo).sort((x, y) => x.periodo.localeCompare(y.periodo))[0];
    if (abierto) return { error: P0(`Cierra primero la liquidación pendiente de ${abierto.periodo.slice(0, 7)}`) };
    const fin = sumarMes(q.p_periodo);
    const rentas = sumaMov("v_pagos_liquidables", o.id, fin);
    const gastos = sumaMov("v_gastos_liquidables", o.id, fin, true);
    const pend = VISTAS.v_gastos_liquidables().filter((r) => r.propietario_id === o.id && r.fecha < fin && !r.liquidacion_id && r.cobrar_a_propietario && r.aprobacion === "pendiente_aprobacion_propietario");
    const prev = db.liquidaciones.filter((x) => x.propietario_id === o.id && x.periodo < q.p_periodo).sort((x, y) => y.periodo.localeCompare(x.periodo))[0];
    const saldo = Math.min(Number(prev?.neto ?? 0), 0);
    const tipo = o.tipo_comision ?? "porcentaje", valor = Number(o.comision_valor ?? o.comision_pct);
    const pct = Math.round(rentas * valor) / 100;
    const comision = tipo === "fija" ? (rentas > 0 ? valor : 0) : tipo === "porcentaje_con_tope" ? Math.min(pct, Number(o.comision_tope)) : pct;
    const neto = Math.round((rentas - comision - gastos + saldo) * 100) / 100;
    if (!l && rentas === 0 && gastos === 0 && saldo === 0) return { error: P0("No hay movimientos que liquidar en este periodo") };
    const campos = { rentas_cobradas: rentas, comision_pct: Number(o.comision_pct), comision_tipo: tipo, comision_valor: valor, comision_tope: tipo === "porcentaje_con_tope" ? Number(o.comision_tope) : null, comision, gastos, saldo_anterior: saldo, neto };
    const nueva = !l;
    if (l) Object.assign(l, campos);
    else { l = { id: randomUUID(), created_at: new Date().toISOString(), propietario_id: o.id, periodo: q.p_periodo, ...campos, estado: "borrador", fecha_pago: null, monto_transferido: null, referencia_pago: null }; db.liquidaciones.push(l); }
    logAccion(a, "settlement_generated", null, null, { liquidacion_id: l.id, propietario_id: o.id, periodo: l.periodo, neto, gastos_pendientes_aprobacion: pend.length, creada: nueva }, q);
    return { data: { id: l.id, creada: nueva, ...campos, gastos_pendientes: pend.length, gastos_pendientes_monto: pend.reduce((s2, r) => s2 + Number(r.monto), 0) } };
  },
  queue_message(q, a) { // imita public.queue_message
    const tel = normTel(q.p_destinatario); if (!tel) return { error: P0("El teléfono del destinatario no es válido") };
    if (!/^[a-z][a-z0-9_]{2,39}$/.test(q.p_plantilla ?? "")) return { error: P0("Plantilla no válida") };
    if (!q.p_cuerpo?.trim() || q.p_cuerpo.length > 4000) return { error: P0("El mensaje debe tener entre 1 y 4000 caracteres") };
    let contrato = q.p_contract_id ?? null;
    if (q.p_cargo_id) { const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") }; contrato = i.co.id; }
    if (q.p_dedupe_key) { const ya = db.outbound_messages.find((m) => m.dedupe_key === q.p_dedupe_key); if (ya) return { data: ya.id }; }
    const m = { id: randomUUID(), canal: "whatsapp", destinatario: tel, destinatario_nombre: q.p_destinatario_nombre ?? null, plantilla: q.p_plantilla, variables: q.p_variables ?? {}, cuerpo: q.p_cuerpo.trim(),
      estado: "borrador", creado_por: a.tipo, creado_por_id: a.id, aprobado_por: null, aprobado_at: null, enviado_at: null, contract_id: contrato, cargo_id: q.p_cargo_id ?? null,
      dedupe_key: q.p_dedupe_key ?? null, proveedor: null, proveedor_msg_id: null, error: null, intentos: 0, envio_iniciado_at: null, created_at: new Date().toISOString() };
    db.outbound_messages.push(m);
    logAccion(a, "message_queued", null, contrato, { message_id: m.id, plantilla: m.plantilla, cargo_id: m.cargo_id }, q);
    return { data: m.id };
  },
  approve_messages(q, a) {
    if (a.tipo !== "human") return { error: err("42501", "Solo una persona puede aprobar mensajes") };
    if (!q.p_ids?.length || q.p_ids.length > 200) return { error: P0("Selecciona entre 1 y 200 mensajes") };
    let n = 0;
    for (const m of db.outbound_messages) if (q.p_ids.includes(m.id) && m.estado === "borrador") {
      Object.assign(m, { estado: "aprobado", aprobado_por: a.id, aprobado_at: new Date().toISOString() }); n++;
      logAccion(a, "message_approved", null, m.contract_id, { message_id: m.id, plantilla: m.plantilla }, {}); db.action_log.at(-1).approved_by = a.id;
    }
    return { data: n };
  },
  discard_message(q, a) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id); if (!m) return { error: P0("El mensaje no existe") };
    if (!["borrador", "aprobado", "fallido"].includes(m.estado)) return { error: P0("Este mensaje ya no se puede descartar") };
    Object.assign(m, { estado: "descartado", motivo_descarte: q.p_motivo ?? null });
    logAccion(a, "message_discarded", null, m.contract_id, { message_id: m.id }, q); return { data: null };
  },
  retry_message(q, a) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id); if (!m) return { error: P0("El mensaje no existe") };
    if (m.estado !== "fallido") return { error: P0("Solo se reintentan los mensajes fallidos") };
    Object.assign(m, { estado: "aprobado", error: null, envio_iniciado_at: null });
    logAccion(a, "message_retry", null, m.contract_id, { message_id: m.id }, q); return { data: null };
  },
  mark_message_sent_manually(q, a) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id); if (!m) return { error: P0("El mensaje no existe") };
    if (!["borrador", "aprobado", "fallido"].includes(m.estado)) return { error: P0("Este mensaje ya no se puede marcar como enviado") };
    Object.assign(m, { estado: "enviado", enviado_at: new Date().toISOString(), proveedor: "manual", error: null, aprobado_por: m.aprobado_por ?? a.id, aprobado_at: m.aprobado_at ?? new Date().toISOString() });
    logAccion(a, "message_sent", null, m.contract_id, { message_id: m.id, proveedor: "manual" }, q); return { data: null };
  },
  begin_message_send(q) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id);
    if (!m || m.estado !== "aprobado" || (m.envio_iniciado_at && Date.parse(m.envio_iniciado_at) > Date.now() - 600000)) return { data: null };
    m.envio_iniciado_at = new Date().toISOString(); m.intentos++;
    return { data: { id: m.id, canal: m.canal, destinatario: m.destinatario, plantilla: m.plantilla, variables: m.variables, cuerpo: m.cuerpo, cargo_id: m.cargo_id, contract_id: m.contract_id } };
  },
  mark_message_sent(q, a) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id); if (!m || m.estado !== "aprobado") return { error: P0("El mensaje no está pendiente de envío") };
    Object.assign(m, { estado: "enviado", enviado_at: new Date().toISOString(), proveedor: q.p_proveedor, proveedor_msg_id: q.p_proveedor_msg_id ?? null, error: null, envio_iniciado_at: null });
    logAccion({ tipo: "agent", id: "system:mensajeria" }, "message_sent", null, m.contract_id, { message_id: m.id, proveedor: q.p_proveedor }, {}); return { data: null };
  },
  mark_message_failed(q) {
    const m = db.outbound_messages.find((x) => x.id === q.p_id); if (!m || m.estado !== "aprobado") return { error: P0("El mensaje no está pendiente de envío") };
    Object.assign(m, { estado: "fallido", error: String(q.p_error ?? "Error desconocido").slice(0, 500), envio_iniciado_at: null });
    logAccion({ tipo: "agent", id: "system:mensajeria" }, "message_failed", null, m.contract_id, { message_id: m.id }, {}); return { data: null };
  },
  list_overdue_charges() {
    const hoy = hoyMx();
    return { data: db.cargos.filter((c) => c.vence < hoy && Number(c.monto) - pagadoDe(c.id) > 0).map((c) => {
      const co = db.contratos.find((x) => x.id === c.contrato_id); const i = db.inquilinos.find((x) => x.id === co.inquilino_id); const { u, pr } = dueno(co.unidad_id);
      return { cargo_id: c.id, contract_id: co.id, inquilino: i?.nombre, telefono_wa: normTel(i?.telefono), propiedad: pr?.nombre, unidad: u?.identificador, periodo: c.periodo, monto: c.monto,
        saldo: Number(c.monto) - pagadoDe(c.id), vence: c.vence, dias_atraso: dias(c.vence, hoy), clabe: co.clabe_referencia ?? null, recordatorios_enviados: c.recordatorios_enviados ?? 0, ultimo_recordatorio: null };
    }) };
  },
  request_expense_approval(q, a) {
    const g = db.gastos.find((x) => x.id === q.p_gasto_id); if (!g) return { error: P0("El gasto no existe") };
    if (g.aprobacion !== "pendiente_aprobacion_propietario") return { error: P0("Este gasto no está pendiente de aprobación") };
    db.aprobaciones_gasto.filter((t) => t.gasto_id === g.id && !t.usada_en).forEach((t) => Object.assign(t, { usada_en: new Date().toISOString(), decision: "reemplazado" }));
    const token = (randomUUID() + randomUUID()).replace(/-/g, "");
    db.aprobaciones_gasto.push({ id: randomUUID(), gasto_id: g.id, token_hash: createHash("sha256").update(token).digest("hex"), expira_en: new Date(Date.now() + (q.p_dias ?? 7) * 86400000).toISOString(), usada_en: null, decision: null });
    logAccion(a, "expense_approval_requested", g.unidad_id, null, { gasto_id: g.id, monto: g.monto, vigencia_dias: q.p_dias ?? 7 }, q);
    return { data: token };
  },
  get_expense_approval(q) {
    const t = /^[0-9a-f]{64}$/.test(q.p_token ?? "") && db.aprobaciones_gasto.find((x) => x.token_hash === createHash("sha256").update(q.p_token).digest("hex"));
    if (!t) return { data: { estado: "invalida" } };
    const g = db.gastos.find((x) => x.id === t.gasto_id); const { u, pr } = dueno(g.unidad_id); const po = db.propietarios.find((p) => p.id === pr.propietario_id);
    return { data: { estado: t.usada_en ? "usada" : Date.parse(t.expira_en) < Date.now() ? "expirada" : "valida", decision: t.decision, expira_en: t.expira_en,
      gasto: { concepto: g.concepto, monto: g.monto, fecha: g.fecha, categoria: g.categoria, proveedor: g.proveedor ?? null, propiedad: pr.nombre, unidad: u.identificador, propietario: po.nombre } } };
  },
  decide_expense_approval(q) {
    if (!["aprobar", "rechazar"].includes(q.p_decision)) return { error: P0("Decisión no válida") };
    const t = /^[0-9a-f]{64}$/.test(q.p_token ?? "") && db.aprobaciones_gasto.find((x) => x.token_hash === createHash("sha256").update(q.p_token).digest("hex"));
    if (!t) return { error: P0("El enlace no es válido") };
    if (t.usada_en) return { error: P0("Este enlace ya se usó") };
    if (Date.parse(t.expira_en) < Date.now()) return { error: P0("El enlace venció: pide uno nuevo a tu administrador") };
    const g = db.gastos.find((x) => x.id === t.gasto_id);
    if (g.aprobacion !== "pendiente_aprobacion_propietario") return { error: P0("Este gasto ya no está pendiente de aprobación") };
    const { pr } = dueno(g.unidad_id); const quien = `owner:${pr.propietario_id}`; const ap = q.p_decision === "aprobar";
    Object.assign(g, { aprobacion: ap ? "aprobado" : "rechazado", aprobacion_por: quien, aprobacion_en: new Date().toISOString(), aprobacion_nota: (q.p_nota ?? "").trim().slice(0, 500) || null });
    if (!ap) g.cobrar_a_propietario = false;
    Object.assign(t, { usada_en: new Date().toISOString(), decision: ap ? "aprobado" : "rechazado" });
    logAccion({ tipo: "human", id: quien }, ap ? "expense_approved" : "expense_rejected", g.unidad_id, null, { gasto_id: g.id, monto: g.monto, canal: "enlace" }, {});
    db.action_log.at(-1).approved_by = quien;
    return { data: ap ? "aprobado" : "rechazado" };
  },
  delete_settlement_draft(q, a) {
    const l = db.liquidaciones.find((x) => x.id === q.p_liquidacion_id); if (!l) return { error: P0("La liquidación no existe") };
    if (l.estado !== "borrador") return { error: CV("Solo se pueden eliminar liquidaciones en borrador") };
    db.liquidaciones = db.liquidaciones.filter((x) => x.id !== l.id);
    logAccion(a, "settlement_draft_deleted", null, null, { liquidacion_id: l.id, propietario_id: l.propietario_id, periodo: l.periodo }, q);
    return { data: null };
  },
  register_reminder_sent(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    const hoy = hoyMx();
    if (!db.recordatorios_log.some((r) => r.cargo_id === i.ca.id && r.tipo === q.p_tipo && r.fecha === hoy)) {
      db.recordatorios_log.push({ id: randomUUID(), cargo_id: i.ca.id, tipo: q.p_tipo, fecha: hoy, marcado_enviado_en: new Date().toISOString(), por: actorUuid(a) });
      i.ca.recordatorios_enviados = (i.ca.recordatorios_enviados ?? 0) + 1;
      logAccion(a, "reminder_marked_sent", i.co.unidad_id, i.co.id, { cargo_id: i.ca.id, tipo: q.p_tipo, recordatorios_enviados: i.ca.recordatorios_enviados }, q);
    }
    return { data: i.ca.recordatorios_enviados ?? 0 };
  },
  undo_reminder_sent(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    const hoy = hoyMx(); const antes = db.recordatorios_log.length;
    db.recordatorios_log = db.recordatorios_log.filter((r) => !(r.cargo_id === i.ca.id && r.tipo === q.p_tipo && r.fecha === hoy));
    if (db.recordatorios_log.length < antes) {
      i.ca.recordatorios_enviados = Math.max((i.ca.recordatorios_enviados ?? 0) - 1, 0);
      logAccion(a, "reminder_unmarked", i.co.unidad_id, i.co.id, { cargo_id: i.ca.id, tipo: q.p_tipo, recordatorios_enviados: i.ca.recordatorios_enviados }, q);
    }
    return { data: i.ca.recordatorios_enviados ?? 0 };
  },
};

// ---------- Fase 2: rieles de cobro (copia SIMULADA de supabase/migrations/…014; la fuente de verdad es el SQL) ----------
const clabeOk = (c) => /^\d{18}$/.test(c ?? "") && ((10 - [...c.slice(0, 17)].reduce((t, ch, i) => t + ((Number(ch) * [3, 7, 1][i % 3]) % 10), 0) % 10) % 10) === Number(c[17]);
const soloPersona = (a) => (a.tipo === "human" ? null : { error: err("42501", "Solo una persona puede tomar esta decisión") });
function aplicarPago(cargoId, monto, fecha, metodo, referencia, origen, path, a) {
  const i = infoCargo(cargoId); if (!i) return { error: P0("El cargo no existe") };
  const saldo = Number(i.ca.monto) - pagadoDe(cargoId);
  const aplicado = Math.min(monto, Math.max(saldo, 0));
  if (aplicado <= 0) return { pago: null, aplicado: 0, saldoRest: saldo };
  const pago = { id: randomUUID(), created_at: new Date().toISOString(), cargo_id: cargoId, monto: Math.round(aplicado * 100) / 100, fecha, metodo, comprobante_path: path ?? null, registrado_por: actorUuid(a), referencia, origen };
  db.pagos.push(pago); recalcCargo(cargoId);
  logAccion(a, "payment_registered", i.co.unidad_id, i.co.id, { pago_id: pago.id, cargo_id: cargoId, monto: pago.monto, fecha, metodo, origen, referencia, con_comprobante: path != null }, {});
  return { pago, aplicado: pago.monto, saldoRest: Math.round((saldo - aplicado) * 100) / 100 };
}
const pendiente = (campos, a) => { const p = { id: randomUUID(), created_at: new Date().toISOString(), estado: "pendiente", cargo_id: null, contrato_id: null, clabe: null, comprobante_path: null, nota: null, motivo: null, pago_id: null, referencia: null, creado_por: a.id, resuelto_por: null, resuelto_en: null, ...campos }; db.pagos_pendientes.push(p); return p; };
Object.assign(RPC, {
  assign_clabe(q, a) {
    const c = db.contratos.find((x) => x.id === q.p_contrato_id); if (!c) return { error: P0("El contrato no existe") };
    if (!["borrador", "activo"].includes(c.estado)) return { error: P0("Solo los contratos en borrador o activos reciben CLABE") };
    if (!clabeOk(q.p_clabe)) return { error: P0("La CLABE no es válida (18 dígitos con dígito verificador correcto)") };
    if (c.clabe_referencia === q.p_clabe) return { data: q.p_clabe };
    if (c.clabe_referencia) return { error: P0("El contrato ya tiene una CLABE asignada") };
    if (db.contratos.some((x) => x.clabe_referencia === q.p_clabe)) return { error: P0("Esa CLABE ya está asignada a otro contrato") };
    c.clabe_referencia = q.p_clabe; c.clabe_proveedor = q.p_proveedor || "mock";
    logAccion(a, "clabe_assigned", c.unidad_id, c.id, { clabe: q.p_clabe, proveedor: c.clabe_proveedor }, q);
    return { data: q.p_clabe };
  },
  mark_charge_paid(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_referencia?.trim()) return { error: P0("La referencia es obligatoria") };
    const fecha = q.p_fecha ?? hoyMx(); if (fecha > hoyMx()) return { error: P0("La fecha del pago no puede ser futura") };
    const dup = db.pagos.find((p) => p.cargo_id === i.ca.id && p.referencia === q.p_referencia && p.origen === "webhook"); if (dup) return { data: { duplicado: true, pago_id: dup.id } };
    const r = aplicarPago(i.ca.id, q.p_monto, fecha, q.p_metodo ?? "spei", q.p_referencia, "webhook", null, a); if (r.error) return r;
    const exc = Math.round((q.p_monto - r.aplicado) * 100) / 100;
    if (exc > 0) { const p = pendiente({ tipo: "excedente", contrato_id: i.co.id, clabe: i.co.clabe_referencia ?? null, monto: exc, fecha, metodo: q.p_metodo ?? "spei", referencia: q.p_referencia, nota: "Excedente sobre el saldo del cargo" }, a);
      logAccion(a, "payment_unmatched", i.co.unidad_id, i.co.id, { pendiente_id: p.id, tipo: "excedente", monto: exc, referencia: q.p_referencia }, { p_minutes: 0 }); }
    return { data: { resultado: exc > 0 ? "excedente" : r.saldoRest > 0 ? "parcial" : "conciliado", pago_id: r.pago?.id ?? null, aplicado: r.aplicado, excedente: exc, saldo_restante: r.saldoRest } };
  },
  receive_payment_webhook(q, a) {
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_referencia?.trim()) return { error: P0("La referencia es obligatoria") };
    if (!/^\d{18}$/.test(q.p_clabe ?? "")) return { error: P0("La CLABE debe tener 18 dígitos") };
    const fecha = q.p_fecha ?? hoyMx(); if (fecha > hoyMx()) return { error: P0("La fecha del pago no puede ser futura") };
    const previo = db.eventos_pago.find((e) => e.referencia === q.p_referencia);
    if (previo) return { data: { ...(previo.resultado ?? {}), duplicado: true } };
    const ev = { id: randomUUID(), referencia: q.p_referencia, clabe: q.p_clabe, monto: q.p_monto, resultado: null, payload: q.p_payload ?? {}, created_at: new Date().toISOString() };
    db.eventos_pago.push(ev);
    const metodo = q.p_metodo ?? "spei";
    const c = db.contratos.find((x) => x.clabe_referencia === q.p_clabe && x.estado === "activo");
    if (!c) {
      const p = pendiente({ tipo: "sin_match", clabe: q.p_clabe, monto: q.p_monto, fecha, metodo, referencia: q.p_referencia, nota: "No hay un contrato activo con esa CLABE" }, a);
      logAccion(a, "payment_unmatched", null, null, { pendiente_id: p.id, tipo: "sin_match", clabe: q.p_clabe, monto: q.p_monto, referencia: q.p_referencia }, { p_minutes: 0 });
      return { data: (ev.resultado = { resultado: "sin_match", pendiente_id: p.id, aplicado: 0, excedente: q.p_monto }) };
    }
    let resto = q.p_monto, ult = 0; const pagos = [];
    for (const k of db.cargos.filter((x) => x.contrato_id === c.id && x.estado !== "pagado").sort((x, y) => x.vence.localeCompare(y.vence) || x.periodo.localeCompare(y.periodo))) {
      if (resto <= 0) break;
      const r = aplicarPago(k.id, resto, fecha, metodo, q.p_referencia, "webhook", null, a);
      if (r.pago) { pagos.push(r.pago.id); resto = Math.round((resto - r.aplicado) * 100) / 100; ult = r.saldoRest; }
    }
    let pid = null;
    if (resto > 0) { const p = pendiente({ tipo: "excedente", contrato_id: c.id, clabe: q.p_clabe, monto: resto, fecha, metodo, referencia: q.p_referencia, nota: pagos.length ? "Excedente sobre los cargos abiertos" : "El contrato no tiene cargos con saldo" }, a); pid = p.id;
      logAccion(a, "payment_unmatched", c.unidad_id, c.id, { pendiente_id: p.id, tipo: "excedente", monto: resto, referencia: q.p_referencia }, { p_minutes: 0 }); }
    return { data: (ev.resultado = { resultado: resto > 0 ? "excedente" : ult > 0 ? "parcial" : "conciliado", pagos, aplicado: Math.round((q.p_monto - resto) * 100) / 100, excedente: resto, pendiente_id: pid }) };
  },
  submit_payment_proof(q, a) {
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    if (!(q.p_monto > 0)) return { error: P0("El monto debe ser mayor a 0") };
    if (!q.p_fecha || q.p_fecha > hoyMx()) return { error: P0("La fecha del pago no puede ser futura") };
    if (!q.p_comprobante_path?.trim()) return { error: P0("Adjunta el comprobante") };
    const saldo = Number(i.ca.monto) - pagadoDe(i.ca.id);
    if (q.p_monto > saldo) return { error: P0(`El comprobante excede el saldo del cargo (saldo: ${saldo})`) };
    const p = pendiente({ tipo: "comprobante", contrato_id: i.co.id, cargo_id: i.ca.id, clabe: i.co.clabe_referencia ?? null, monto: q.p_monto, fecha: q.p_fecha, metodo: q.p_metodo, comprobante_path: q.p_comprobante_path, nota: q.p_nota?.trim() || null }, a);
    logAccion(a, "payment_proof_submitted", i.co.unidad_id, i.co.id, { pendiente_id: p.id, cargo_id: i.ca.id, monto: q.p_monto, metodo: q.p_metodo }, q);
    return { data: p.id };
  },
  confirm_payment_proof(q, a) {
    const no = soloPersona(a); if (no) return no;
    const p = db.pagos_pendientes.find((x) => x.id === q.p_id && x.tipo === "comprobante"); if (!p) return { error: P0("El comprobante no existe") };
    if (p.estado !== "pendiente") return { error: P0("Este comprobante ya fue resuelto") };
    const r = aplicarPago(p.cargo_id, p.monto, p.fecha, p.metodo, p.referencia, "comprobante", p.comprobante_path, a);
    if (r.error) return r;
    if (!r.pago || r.aplicado < p.monto) return { error: P0("El cargo ya no tiene saldo suficiente para este comprobante. Recházalo o ajusta el cargo.") };
    Object.assign(p, { estado: "confirmado", pago_id: r.pago.id, resuelto_por: a.id, resuelto_en: new Date().toISOString() });
    const i = infoCargo(p.cargo_id);
    logAccion(a, "payment_proof_confirmed", i.co.unidad_id, i.co.id, { pendiente_id: p.id, pago_id: r.pago.id, cargo_id: p.cargo_id, monto: p.monto }, q);
    db.action_log.at(-1).approved_by = a.id;
    return { data: r.pago.id };
  },
  reject_payment_proof(q, a) {
    const no = soloPersona(a); if (no) return no;
    if (!q.p_motivo?.trim()) return { error: P0("Indica el motivo del rechazo") };
    const p = db.pagos_pendientes.find((x) => x.id === q.p_id && x.tipo === "comprobante"); if (!p) return { error: P0("El comprobante no existe") };
    if (p.estado !== "pendiente") return { error: P0("Este comprobante ya fue resuelto") };
    Object.assign(p, { estado: "rechazado", motivo: q.p_motivo.trim(), resuelto_por: a.id, resuelto_en: new Date().toISOString() });
    const i = infoCargo(p.cargo_id);
    logAccion(a, "payment_proof_rejected", i?.co.unidad_id, i?.co.id, { pendiente_id: p.id, cargo_id: p.cargo_id, monto: p.monto, motivo: p.motivo }, q);
    db.action_log.at(-1).approved_by = a.id;
    return { data: null };
  },
  assign_pending_payment(q, a) {
    const no = soloPersona(a); if (no) return no;
    const p = db.pagos_pendientes.find((x) => x.id === q.p_id && x.tipo !== "comprobante"); if (!p) return { error: P0("El pago pendiente no existe") };
    if (p.estado !== "pendiente") return { error: P0("Este pago ya fue resuelto") };
    const i = infoCargo(q.p_cargo_id); if (!i) return { error: P0("El cargo no existe") };
    const r = aplicarPago(i.ca.id, p.monto, p.fecha, p.metodo, p.referencia, "conciliacion", null, a);
    if (!r.pago) return { error: P0("Ese cargo no tiene saldo pendiente") };
    const resto = Math.round((p.monto - r.aplicado) * 100) / 100;
    if (resto > 0) Object.assign(p, { monto: resto, tipo: "excedente" });
    else Object.assign(p, { estado: "asignado", cargo_id: i.ca.id, contrato_id: i.co.id, pago_id: r.pago.id, resuelto_por: a.id, resuelto_en: new Date().toISOString() });
    logAccion(a, "pending_payment_assigned", i.co.unidad_id, i.co.id, { pendiente_id: p.id, cargo_id: i.ca.id, pago_id: r.pago.id, aplicado: r.aplicado, resto }, q);
    db.action_log.at(-1).approved_by = a.id;
    return { data: { pago_id: r.pago.id, aplicado: r.aplicado, resto } };
  },
  discard_pending_payment(q, a) {
    const no = soloPersona(a); if (no) return no;
    if (!q.p_motivo?.trim()) return { error: P0("Indica el motivo (por ejemplo, «devuelto al ordenante»)") };
    const p = db.pagos_pendientes.find((x) => x.id === q.p_id && x.tipo !== "comprobante"); if (!p) return { error: P0("El pago pendiente no existe") };
    if (p.estado !== "pendiente") return { error: P0("Este pago ya fue resuelto") };
    Object.assign(p, { estado: "descartado", motivo: q.p_motivo.trim(), resuelto_por: a.id, resuelto_en: new Date().toISOString() });
    logAccion(a, "pending_payment_discarded", null, p.contrato_id, { pendiente_id: p.id, monto: p.monto, motivo: p.motivo }, q);
    db.action_log.at(-1).approved_by = a.id;
    return { data: null };
  },
});

function rest(req, res, url, raw) {
  const tabla = url.pathname.replace("/rest/v1/", "");
  const quiereObjeto = (req.headers.accept ?? "").includes("vnd.pgrst.object");
  const representacion = (req.headers.prefer ?? "").includes("return=representation");
  const select = url.searchParams.get("select");
  const responder = (rows, code = 200) => {
    if (quiereObjeto) return rows.length === 1 ? send(res, code, rows[0]) : send(res, 406, err("PGRST116", "JSON object requested, multiple (or no) rows returned"));
    return send(res, code, rows);
  };
  if (tabla.startsWith("rpc/")) {
    const nombre = tabla.slice(4);
    const args = JSON.parse(raw || "{}");
    if (nombre === "actualizar_estados_cargos") {
      if (userOf(req)) return send(res, 403, err("42501", "permission denied for function actualizar_estados_cargos"));
      let cambiados = 0;
      for (const c of db.cargos) {
        if (c.estado === "pagado") continue;
        const antes = c.estado; recalcCargo(c.id); if (c.estado !== antes) cambiados++;
      }
      if (cambiados > 0) logAccion({ tipo: "agent", id: "system:cron" }, "charge_states_updated", null, null, { actualizados: cambiados }, {});
      return send(res, 200, cambiados);
    }
    if (nombre === "marcar_liquidacion_pagada") {
      const a = actorDe(req, nombre, null);
      if (!a) return send(res, 403, err("42501", "No autorizado"));
      const e = marcarPagada(args, actorUuid(a) ?? a.id); if (e) return send(res, 400, e);
      const l = db.liquidaciones.find((x) => x.id === args.p_id);
      logAccion(a, "settlement_paid", null, null, { liquidacion_id: l.id, propietario_id: l.propietario_id, periodo: l.periodo, neto: l.neto, fecha_pago: args.p_fecha, monto_transferido: l.monto_transferido, referencia: l.referencia_pago }, {});
      return send(res, 200, null);
    }
    if (!RPC[nombre]) return send(res, 404, err("PGRST202", `Could not find the function public.${nombre} in the schema cache`));
    const a = actorDe(req, nombre, args.p_actor_id);
    if (!a) return send(res, 403, err("42501", "No autorizado"));
    const r = RPC[nombre](args, a);
    return r.error ? send(res, r.error.code === "P0001" ? 400 : 409, r.error) : send(res, 200, r.data);
  }
  const propId = propietarioDe(req);
  // MOCK_SIN_MIGRACION_9=1 simula una base a la que le falta la columna configuracion.datos_pago (PostgREST: PGRST204).
  if (process.env.MOCK_SIN_MIGRACION_9 === "1" && tabla === "configuracion" && ((url.searchParams.get("select") ?? "").includes("datos_pago") || raw.includes("datos_pago"))) {
    return send(res, 400, err("PGRST204", "Could not find the 'datos_pago' column of 'configuracion' in the schema cache"));
  }
  if (tabla in VISTAS) {
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, err("42809", "cannot modify a view"));
    let base = VISTAS[tabla]();
    if (propId) base = base.filter((r) => vistaVisible(tabla, r, propId));
    return responder(filtrar(tabla, url.searchParams, base).map((r) => proyectar(tabla, r, select)));
  }
  if (propId && tabla in db && !["GET", "HEAD"].includes(req.method)) return send(res, 403, err("42501", `permission denied for table ${tabla}`));
  // Migración 13: nadie (authenticated ni service_role) escribe directo en estas tablas; los scripts de prueba (sin Authorization) preparan datos.
  if (req.headers.authorization && PROTEGIDAS.has(tabla) && !["GET", "HEAD"].includes(req.method)) return send(res, 403, err("42501", `permission denied for table ${tabla}`));
  if (!(tabla in db)) return send(res, 404, err("42P01", `relation "${tabla}" does not exist`));

  if (req.method === "GET" || req.method === "HEAD") {
    const rows = filtrar(tabla, url.searchParams, propId ? rlsProp(tabla, propId) : undefined);
    if (req.method === "HEAD") { res.writeHead(200, { "content-range": `*/${rows.length}` }); return res.end(); }
    return responder(rows.map((r) => proyectar(tabla, r, select)));
  }
  if (req.method === "POST") {
    const cuerpo = JSON.parse(raw || "{}"); const filas = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
    const nuevas = [];
    for (const f of filas) {
      if ((req.headers.prefer ?? "").includes("merge-duplicates") && f.id && db[tabla].some((x) => x.id === f.id)) { // upsert
        Object.assign(db[tabla].find((x) => x.id === f.id), f); nuevas.push(f); continue;
      }
      const llaves = { cargos: ["contrato_id", "periodo"], recordatorios_log: ["cargo_id", "tipo", "fecha"] }[tabla];
      if (llaves && db[tabla].some((x) => llaves.every((k) => x[k] === f[k]))) {
        if ((req.headers.prefer ?? "").includes("ignore-duplicates")) continue; // ON CONFLICT DO NOTHING
        return send(res, 409, err("23505", `duplicate key value violates unique constraint "${tabla}_${llaves.join("_")}_key"`));
      }
      const fila = { id: randomUUID(), created_at: new Date().toISOString(), ...f };
      const e = validarInsert(tabla, fila) ?? reglasEspeciales(tabla, fila, true); if (e) return send(res, 409, e);
      db[tabla].push(fila); nuevas.push(fila);
      if (tabla === "pagos") recalcCargo(fila.cargo_id);
      if (tabla === "contratos") sincronizarUnidad(fila.unidad_id);
    }
    return representacion ? responder(nuevas.map((r) => proyectar(tabla, r, select)), 201) : send(res, 201);
  }
  if (req.method === "PATCH") {
    const cambios = JSON.parse(raw || "{}"); const rows = filtrar(tabla, url.searchParams);
    if (tabla === "liquidaciones" && rows.some((r) => r.estado === "pagada")) return send(res, 409, err("23514", "Una liquidación pagada no se puede modificar ni eliminar"));
    for (const r of rows) {
      const nueva = { ...r, ...cambios };
      const e = validarInsert(tabla, nueva) ?? reglasEspeciales(tabla, nueva, false); if (e) return send(res, 409, e);
      Object.assign(r, cambios, tabla === "incidencias" ? { resuelta_en: nueva.resuelta_en } : tabla === "propietarios" ? { comision_pct: nueva.comision_pct, comision_tope: nueva.comision_tope } : {});
      if (tabla === "pagos") recalcCargo(r.cargo_id);
      if (tabla === "contratos") sincronizarUnidad(r.unidad_id);
    }
    return representacion ? responder(rows.map((r) => proyectar(tabla, r, select))) : send(res, 204);
  }
  if (req.method === "DELETE") {
    const rows = filtrar(tabla, url.searchParams);
    if (tabla === "liquidaciones" && rows.some((r) => r.estado === "pagada")) return send(res, 409, err("23514", "Una liquidación pagada no se puede modificar ni eliminar"));
    for (const r of rows) if (hayHijos(tabla, r)) return send(res, 409, err("23503", `update or delete on table "${tabla}" violates foreign key constraint`));
    db[tabla] = db[tabla].filter((r) => !rows.includes(r));
    if (tabla === "pagos") rows.forEach((r) => recalcCargo(r.cargo_id));
    if (tabla === "contratos") rows.forEach((r) => sincronizarUnidad(r.unidad_id));
    return representacion ? responder(rows) : send(res, 204);
  }
  send(res, 405, {});
}

// ---------- servidor ----------
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
const userById = (id) => Object.entries(USERS).find(([, u]) => u.id === id);
const userOf = (req) => { const t = (req.headers.authorization ?? "").replace("Bearer ", ""); try { return userById(JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sub); } catch { return null; } };
const jwtDe = (u) => { const now = Math.floor(Date.now() / 1000); return { now, jwt: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, role: "authenticated", exp: now + 3600, aud: "authenticated" })}.sig` }; };

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let raw = ""; req.on("data", (d) => (raw += d)).on("end", () => {
    const p = url.pathname;
    if (p === "/__estado") return send(res, 200, { db, storage: [...storage], users: Object.keys(USERS) }); // inspección en pruebas

    if (p === "/auth/v1/token") {
      const { email, password } = JSON.parse(raw); const u = USERS[email];
      if (!u || u.pass !== password) return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
      const { now, jwt } = jwtDe(u);
      return send(res, 200, { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r-" + u.id,
        user: { id: u.id, aud: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });
    }
    if (p === "/auth/v1/user" && req.method === "GET") { const e = userOf(req); return e ? send(res, 200, { id: e[1].id, aud: "authenticated", email: e[0], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }) : send(res, 401, { msg: "bad jwt" }); }
    if (p === "/auth/v1/user" && req.method === "PUT") { // updateUser({password})
      const e = userOf(req); if (!e) return send(res, 401, { msg: "bad jwt" });
      const { password } = JSON.parse(raw); if (password) e[1].pass = password;
      return send(res, 200, { id: e[1].id, aud: "authenticated", email: e[0], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    if (p === "/auth/v1/health") return send(res, 200, { name: "GoTrue", version: "mock" });
    if (p === "/auth/v1/logout") return send(res, 204);
    // Admin de Auth (service role)
    if (p === "/auth/v1/admin/users" && req.method === "GET") {
      return send(res, 200, { aud: "authenticated", users: Object.entries(USERS).map(([email, u]) => ({ id: u.id, email, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() })) });
    }
    if (p === "/auth/v1/admin/users" && req.method === "POST") {
      const { email, password } = JSON.parse(raw);
      if (USERS[email]) return send(res, 422, { code: "email_exists", msg: "A user with this email address has already been registered", message: "already registered" });
      const id = randomUUID(); USERS[email] = { id, pass: password };
      return send(res, 200, { id, aud: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    const adm = p.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (adm && req.method === "GET") {
      const e = userById(adm[1]); if (!e) return send(res, 404, { msg: "not found" });
      return send(res, 200, { id: e[1].id, aud: "authenticated", email: e[0], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    if (adm && req.method === "PUT") {
      const e = userById(adm[1]); if (!e) return send(res, 404, { msg: "not found" });
      const { password, email } = JSON.parse(raw); if (password) e[1].pass = password;
      if (email && email !== e[0]) { USERS[email] = e[1]; delete USERS[e[0]]; }
      return send(res, 200, { id: adm[1], email: email ?? e[0] });
    }
    if (adm && req.method === "DELETE") {
      const e = userById(adm[1]); if (e) delete USERS[e[0]];
      db.profiles = db.profiles.filter((x) => x.id !== adm[1]); // ON DELETE CASCADE
      return send(res, 200, {});
    }

    if (p === "/rest/v1/profiles" && req.method === "GET") { // los usuarios sin fila = huérfano
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      if (id === "u-permiso") return send(res, 401, { code: "42501", message: "permission denied for table profiles" });
      const rows = id ? db.profiles.filter((x) => x.id === id) : filtrar("profiles", url.searchParams);
      const obj = (req.headers.accept ?? "").includes("vnd.pgrst.object");
      return obj ? (rows.length === 1 ? send(res, 200, rows[0]) : send(res, 406, err("PGRST116", "no rows"))) : send(res, 200, rows);
    }
    if (p.startsWith("/rest/v1/")) return rest(req, res, url, raw);

    // Storage
    const up = p.match(/^\/storage\/v1\/object\/(?!sign)([^/]+)\/(.+)$/);
    if (up && req.method === "POST") { storage.add(`${up[1]}/${decodeURIComponent(up[2])}`); return send(res, 200, { Key: `${up[1]}/${up[2]}` }); }
    const rm = p.match(/^\/storage\/v1\/object\/([^/]+)$/);
    if (rm && req.method === "DELETE") { const { prefixes } = JSON.parse(raw); prefixes.forEach((x) => storage.delete(`${rm[1]}/${x}`)); return send(res, 200, prefixes.map((name) => ({ name }))); }
    const sg = p.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/);
    if (sg && req.method === "POST") {
      const quien = propietarioDe(req);
      if (quien && !puedeLeerArchivo(quien, sg[1], decodeURIComponent(sg[2]))) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
    }
    if (sg && req.method === "POST") return send(res, 200, { signedURL: `/object/sign/${sg[1]}/${sg[2]}?token=mock` });

    send(res, 404, { msg: `mock: sin ruta ${req.method} ${p}` });
  });
}).listen(54321, () => console.log("mock listo"));
