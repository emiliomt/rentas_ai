// Supabase simulado MÍNIMO para pruebas de humo (NO es Supabase): Auth + PostgREST en memoria + Storage.
// Imita lo que usa la app: filtros eq/ilike, embeds (to-one / to-many / count), FK y únicos básicos,
// Prefer: return=representation, Accept: object+json, HEAD count, storage upload/remove/sign y admin de Auth.
import http from "node:http";
import { randomUUID } from "node:crypto";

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
  propietarios: [], propiedades: [], unidades: [], inquilinos: [], contratos: [], cargos: [], pagos: [], gastos: [], incidencias: [], liquidaciones: [], recordatorios_log: [],
  configuracion: [{ id: 1, comision_default_pct: 5, dias_gracia: 3, dias_aviso_previo: 3, datos_pago: null }],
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
      cobrar_a_propietario: g.cobrar_a_propietario, liquidacion_id: g.liquidacion_id ?? null, propietario_id: pr?.propietario_id, propiedad: pr?.nombre, unidad: u?.identificador, unidad_id: u?.id };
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
const sumaMov = (vista, propId, fin, soloCobrable) => VISTAS[vista]().filter((r) => r.propietario_id === propId && r.fecha < fin && !r.liquidacion_id && (!soloCobrable || r.cobrar_a_propietario)).reduce((s, r) => s + Number(r.monto), 0);
const sumarMes = (iso) => { const [y, m] = iso.split("-").map(Number); return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`; };
function marcarPagada({ p_id, p_fecha }, usuario) { // imita public.marcar_liquidacion_pagada
  const l = db.liquidaciones.find((x) => x.id === p_id);
  if (!l) return err("23514", "La liquidación no existe");
  if (l.estado === "pagada") return err("23514", "La liquidación ya está pagada");
  if (!p_fecha || p_fecha > hoyMx()) return err("23514", "La fecha de pago de la liquidación no puede ser futura");
  const previo = db.liquidaciones.filter((x) => x.propietario_id === l.propietario_id && x.estado === "borrador" && x.periodo < l.periodo).sort((a, b) => a.periodo.localeCompare(b.periodo))[0];
  if (previo) return err("23514", `Cierra primero la liquidación pendiente de ${previo.periodo.slice(0, 7)}`);
  const fin = sumarMes(l.periodo);
  if (Math.abs(sumaMov("v_pagos_liquidables", l.propietario_id, fin) - Number(l.rentas_cobradas)) > 1e-9 || Math.abs(sumaMov("v_gastos_liquidables", l.propietario_id, fin, true) - Number(l.gastos)) > 1e-9)
    return err("23514", "La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada");
  VISTAS.v_pagos_liquidables().filter((r) => r.propietario_id === l.propietario_id && r.fecha < fin && !r.liquidacion_id).forEach((r) => (db.pagos.find((x) => x.id === r.pago_id).liquidacion_id = l.id));
  VISTAS.v_gastos_liquidables().filter((r) => r.propietario_id === l.propietario_id && r.fecha < fin && !r.liquidacion_id && r.cobrar_a_propietario).forEach((r) => (db.gastos.find((x) => x.id === r.gasto_id).liquidacion_id = l.id));
  Object.assign(l, { estado: "pagada", fecha_pago: p_fecha, pagada_por: usuario });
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
    if (tabla === "rpc/actualizar_estados_cargos") {
      if (userOf(req)) return send(res, 403, err("42501", "permission denied for function actualizar_estados_cargos"));
      let cambiados = 0;
      for (const c of db.cargos) {
        if (c.estado === "pagado") continue;
        const antes = c.estado; recalcCargo(c.id); if (c.estado !== antes) cambiados++;
      }
      return send(res, 200, cambiados);
    }
    if (tabla !== "rpc/marcar_liquidacion_pagada") return send(res, 404, err("42883", "function does not exist"));
    const e = marcarPagada(JSON.parse(raw || "{}"), "u-admin"); return e ? send(res, 400, e) : send(res, 200, null);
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
      Object.assign(r, cambios, tabla === "incidencias" ? { resuelta_en: nueva.resuelta_en } : {});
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
