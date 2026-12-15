#!/usr/bin/env node
// Piloto Fase 0: copia `configuracion` y `propietarios` de Supabase (Postgres) a MongoDB Atlas.
// Idempotente (upsert por _id = uuid original) y de SOLO LECTURA sobre Supabase.
//
//   node --env-file=.env.local scripts/migracion/exportar-a-mongo.mjs --dry-run     # no escribe; muestra qué haría
//   node --env-file=.env.local scripts/migracion/exportar-a-mongo.mjs               # escribe y verifica por conteo + huella
//
// Variables: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (solo servidor; nunca se imprime), MONGODB_URI, MONGODB_DB (opcional).
import { createClient } from "@supabase/supabase-js";
import {
  aCentavos, docDeConfiguracionFila, docDePropietarioFila, huella,
} from "../../src/lib/db/transformar.ts";
import { docDeEventoFila, docDePagoFila, docDePendienteFila } from "../../src/lib/db/pagos-transformar.ts";
import { docDeAprobacionFila, docDeGastoFila, docDeLiquidacionFila } from "../../src/lib/db/liquidacion-transformar.ts";
import { INDICES_LIQUIDACION } from "../../src/lib/db/liquidacion-indices.ts";
import { INDICES_COLOCACION, INDICES_INCIDENCIAS, INDICES_MENSAJES } from "../../src/lib/db/operaciones-indices.ts";
import { docDeAplicanteFila, docDeIncidenciaFila, docDeMensajeFila } from "../../src/lib/db/operaciones-transformar.ts";
import {
  docDeCargoFila, docDeContratoFila, docDeInquilinoFila, docDePropiedadFila, docDeUnidadFila,
} from "../../src/lib/db/cluster-transformar.ts";

const dry = process.argv.includes("--dry-run");
const fallar = (m) => { console.error(`✘ ${m}`); process.exit(1); };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const uri = process.env.MONGODB_URI?.trim();
if (!url || !service) fallar("Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY.");
if (!dry && !uri) fallar("Falta MONGODB_URI (o usa --dry-run).");

const sb = createClient(url, service, { auth: { persistSession: false } });
const COLS = "id, nombre, email, telefono, rfc, clabe, tipo_comision, comision_valor, comision_tope, comision_colocacion, created_at, updated_at";

const CONTRATO = "id, unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, archivo_pdf, estado, tiene_garantia, garantia_pct, garantia_tope_meses, proveedor_garantia, poliza_numero, poliza_vigencia, clabe_referencia, clabe_proveedor";
const leer = async (q) => { const { data, error } = await q; if (error) fallar(`No se pudo leer Supabase: ${error.message}`); return data ?? []; };
const props = await leer(sb.from("propietarios").select(COLS));
const cfg = (await leer(sb.from("configuracion").select("comision_default_pct, dias_gracia, dias_aviso_previo, umbral_aprobacion_gasto, colocacion_ingreso_multiplo, colocacion_buro_sin_graves, colocacion_min_referencias, colocacion_antiguedad_min_meses").eq("id", 1)))[0] ?? null;
const propiedades = await leer(sb.from("propiedades").select("id, nombre, direccion, ciudad, propietario_id"));
const unidades = await leer(sb.from("unidades").select("id, propiedad_id, identificador, estado"));
const inquilinos = await leer(sb.from("inquilinos").select("id, nombre, telefono, email, aval_texto, aval_archivo, ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias"));
const contratos = await leer(sb.from("contratos").select(CONTRATO));
const pagos = await leer(sb.from("pagos").select("id, cargo_id, monto, fecha, metodo, comprobante_path, registrado_por, liquidacion_id, referencia, origen, created_at"));
const pendientes = await leer(sb.from("pagos_pendientes").select("id, tipo, estado, contrato_id, cargo_id, clabe, monto, fecha, metodo, referencia, comprobante_path, nota, motivo, pago_id, creado_por, resuelto_por, resuelto_en, created_at"));
const eventos = await leer(sb.from("eventos_pago").select("referencia, clabe, monto, resultado, payload, created_at"));
const gastos = await leer(sb.from("gastos").select("id, unidad_id, concepto, categoria, monto, fecha, proveedor, comprobante_path, cobrar_a_propietario, registrado_por, liquidacion_id, aprobacion, aprobacion_por, aprobacion_en, aprobacion_nota, created_at"));
const aprobaciones = await leer(sb.from("aprobaciones_gasto").select("id, gasto_id, token_hash, expira_en, usada_en, decision, creada_por, created_at"));
const liquidaciones = await leer(sb.from("liquidaciones").select("id, propietario_id, periodo, rentas_cobradas, comision_pct, comision_tipo, comision_valor, comision_tope, comision, gastos, saldo_anterior, neto, estado, fecha_pago, pagada_por, monto_transferido, referencia_pago, created_at, updated_at"));
const incidencias = await leer(sb.from("incidencias").select("id, unidad_id, descripcion, prioridad, estado, fotos, fecha, resuelta_en, created_at, updated_at"));
const mensajes = await leer(sb.from("outbound_messages").select("id, canal, destinatario, destinatario_nombre, plantilla, variables, cuerpo, estado, creado_por, creado_por_id, aprobado_por, aprobado_at, enviado_at, contract_id, cargo_id, dedupe_key, proveedor, proveedor_msg_id, error, intentos, envio_iniciado_at, motivo_descarte, created_at"));
const aplicantes = await leer(sb.from("applicants").select("id, unidad_id, etapa, nombre, telefono, email, renta_propuesta, ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias, documentos, notas, decidido_por, decidido_at, decision_motivo, evaluacion_al_decidir, inquilino_id, contrato_id, created_at, updated_at"));
const cargos = await leer(sb.from("cargos").select("id, contrato_id, periodo, monto, vence, estado, recordatorios_enviados"));

const docsProps = (props ?? []).map(docDePropietarioFila);
const docCfg = cfg ? { ...docDeConfiguracionFila(cfg), umbralAprobacionGastoCentavos: aCentavos(cfg.umbral_aprobacion_gasto ?? 2000),
  colocacion: { ingresoMultiplo: Number(cfg.colocacion_ingreso_multiplo), buroSinGraves: cfg.colocacion_buro_sin_graves, minReferencias: cfg.colocacion_min_referencias, antiguedadMinMeses: cfg.colocacion_antiguedad_min_meses } } : null;
// propietarioId se desnormaliza (unidad → propiedad → propietario): reemplaza a las políticas RLS por tabla.
const propDePropiedad = new Map(propiedades.map((p) => [p.id, p.propietario_id]));
const propDeUnidad = new Map(unidades.map((u) => [u.id, propDePropiedad.get(u.propiedad_id)]));
const unidadDeContrato = new Map(contratos.map((c) => [c.id, c.unidad_id]));
const huerfanos = unidades.filter((u) => !propDeUnidad.get(u.id)).length + contratos.filter((c) => !propDeUnidad.get(c.unidad_id)).length
  + cargos.filter((c) => !propDeUnidad.get(unidadDeContrato.get(c.contrato_id))).length;
const cargoPorId = new Map(cargos.map((c) => [c.id, c]));
const ctxCargo = (cargoId) => { const c = cargoPorId.get(cargoId); const u = c && unidadDeContrato.get(c.contrato_id); return c && u ? { contratoId: c.contrato_id, unidadId: u, propietarioId: propDeUnidad.get(u) } : null; };
const pagosHuerfanos = pagos.filter((p) => !ctxCargo(p.cargo_id)).length;
if (pagosHuerfanos) fallar(`${pagosHuerfanos} pagos sin cargo resoluble: corrige los datos antes de migrar.`);
if (huerfanos) fallar(`${huerfanos} unidades/contratos sin propietario resoluble: corrige los datos antes de migrar.`);
const gastosHuerfanos = gastos.filter((g) => !propDeUnidad.get(g.unidad_id)).length;
if (gastosHuerfanos) fallar(`${gastosHuerfanos} gastos sin propietario resoluble: corrige los datos antes de migrar.`);
const incHuerfanas = incidencias.filter((i) => !propDeUnidad.get(i.unidad_id)).length;
if (incHuerfanas) fallar(`${incHuerfanas} incidencias sin propietario resoluble: corrige los datos antes de migrar.`);
const conjuntos = {
  propiedades: propiedades.map(docDePropiedadFila),
  unidades: unidades.map((u) => docDeUnidadFila(u, propDeUnidad.get(u.id))),
  inquilinos: inquilinos.map(docDeInquilinoFila),
  contratos: contratos.map((c) => docDeContratoFila(c, propDeUnidad.get(c.unidad_id))),
  pagos: pagos.map((p) => docDePagoFila(p, ctxCargo(p.cargo_id))),
  pagosPendientes: pendientes.map(docDePendienteFila),
  eventosPago: eventos.map(docDeEventoFila),
  gastos: gastos.map((g) => docDeGastoFila(g, propDeUnidad.get(g.unidad_id))),
  aprobacionesGasto: aprobaciones.map(docDeAprobacionFila),
  liquidaciones: liquidaciones.map(docDeLiquidacionFila),
  incidencias: incidencias.map((i) => docDeIncidenciaFila(i, propDeUnidad.get(i.unidad_id))),
  mensajes: mensajes.map(docDeMensajeFila),
  aplicantes: aplicantes.map(docDeAplicanteFila),
  cargos: cargos.map((c) => { const u = unidadDeContrato.get(c.contrato_id); return docDeCargoFila(c, u, propDeUnidad.get(u)); }),
};
console.log(`Origen: ${docsProps.length} propietarios, configuración ${docCfg ? "sí" : "NO"}, ` + Object.entries(conjuntos).map(([k, v]) => `${v.length} ${k}`).join(", ") + ".");
if (dry) { console.log("--dry-run: no se escribió nada."); process.exit(0); }

const { MongoClient } = await import("mongodb");
const cliente = await new MongoClient(uri).connect();
try {
  const db = cliente.db(process.env.MONGODB_DB?.trim() || "anzu_rentas");
  const P = db.collection("propietarios");
  const C = db.collection("configuracion");
  await P.createIndex({ email: 1 }, { unique: true });
  if (docsProps.length) {
    await P.bulkWrite(docsProps.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })));
  }
  if (docCfg) await C.replaceOne({ _id: "global" }, docCfg, { upsert: true });

  // Colecciones del clúster contratos. Índices únicos primero: son la defensa de fondo de las reglas de negocio.
  await db.collection("contratos").createIndex({ unidadId: 1 }, { unique: true, partialFilterExpression: { estado: "activo" }, name: "contratos_unidad_activo_uniq" });
  await db.collection("contratos").createIndex({ "clabe.referencia": 1 }, { unique: true, partialFilterExpression: { "clabe.referencia": { $type: "string" } }, name: "contratos_clabe_uniq" });
  await db.collection("contratos").createIndex({ propietarioId: 1, estado: 1, fechaFin: 1 }, { name: "contratos_alcance_idx" });
  await db.collection("cargos").createIndex({ contratoId: 1, periodo: 1 }, { unique: true, name: "cargos_contrato_periodo_uniq" });
  await db.collection("cargos").createIndex({ estado: 1, vence: 1 }, { name: "cargos_estado_vence_idx" });
  await db.collection("cargos").createIndex({ propietarioId: 1, periodo: 1 }, { name: "cargos_alcance_idx" });
  await db.collection("pagos").createIndex({ cargoId: 1 }, { name: "pagos_cargo_idx" });
  await db.collection("pagos").createIndex({ cargoId: 1, referencia: 1 }, { unique: true, partialFilterExpression: { origen: "webhook", referencia: { $type: "string" } }, name: "pagos_webhook_ref_uniq" });
  await db.collection("pagos").createIndex({ propietarioId: 1, fecha: 1 }, { name: "pagos_alcance_idx" });
  await db.collection("pagos").createIndex({ liquidacionId: 1 }, { name: "pagos_liquidacion_idx" });
  await db.collection("pagosPendientes").createIndex({ estado: 1, creadoEn: -1 }, { name: "pendientes_estado_idx" });
  const NOMBRE_COL = { gastos: "gastos", aprobaciones: "aprobacionesGasto", liquidaciones: "liquidaciones" };
  for (const i of INDICES_LIQUIDACION) await db.collection(NOMBRE_COL[i.coleccion]).createIndex(i.llave, i.opciones);
  for (const i of [...INDICES_INCIDENCIAS, ...INDICES_MENSAJES, ...INDICES_COLOCACION]) await db.collection(i.coleccion).createIndex(i.llave, i.opciones);
  await db.collection("unidades").createIndex({ propiedadId: 1, identificador: 1 }, { unique: true });
  for (const [nombre, docs] of Object.entries(conjuntos)) {
    if (docs.length) await db.collection(nombre).bulkWrite(docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })));
    const destinoC = await db.collection(nombre).find({}).toArray();
    const ord = (xs) => [...xs].sort((a, b) => a._id.localeCompare(b._id));
    if (destinoC.length !== docs.length || huella(ord(destinoC)) !== huella(ord(docs))) fallar(`Verificación fallida en ${nombre}.`);
    console.log(`✔ ${nombre}: ${destinoC.length} documentos idénticos (huella).`);
  }

  const destino = await P.find({}).toArray();
  const ok = destino.length === docsProps.length
    && huella([...destino].sort((a, b) => a._id.localeCompare(b._id))) === huella([...docsProps].sort((a, b) => a._id.localeCompare(b._id)));
  const okCfg = !docCfg || huella(await C.findOne({ _id: "global" })) === huella(docCfg);
  if (!ok || !okCfg) fallar("Verificación fallida: el destino no coincide con el origen.");
  console.log(`✔ Verificado: ${destino.length} propietarios y configuración idénticos (huella).`);
} finally {
  await cliente.close();
}
