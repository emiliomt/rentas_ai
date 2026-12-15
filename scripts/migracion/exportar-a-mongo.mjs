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
  docDeConfiguracionFila, docDePropietarioFila, huella,
} from "../../src/lib/db/transformar.ts";

const dry = process.argv.includes("--dry-run");
const fallar = (m) => { console.error(`✘ ${m}`); process.exit(1); };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const uri = process.env.MONGODB_URI?.trim();
if (!url || !service) fallar("Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY.");
if (!dry && !uri) fallar("Falta MONGODB_URI (o usa --dry-run).");

const sb = createClient(url, service, { auth: { persistSession: false } });
const COLS = "id, nombre, email, telefono, rfc, clabe, tipo_comision, comision_valor, comision_tope, comision_colocacion, created_at, updated_at";

const [{ data: props, error: e1 }, { data: cfg, error: e2 }] = await Promise.all([
  sb.from("propietarios").select(COLS),
  sb.from("configuracion").select("comision_default_pct, dias_gracia, dias_aviso_previo").eq("id", 1).maybeSingle(),
]);
if (e1 || e2) fallar(`No se pudo leer Supabase: ${(e1 ?? e2).message}`);

const docsProps = (props ?? []).map(docDePropietarioFila);
const docCfg = cfg ? docDeConfiguracionFila(cfg) : null;
console.log(`Origen: ${docsProps.length} propietarios, configuración ${docCfg ? "sí" : "NO"}.`);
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

  const destino = await P.find({}).toArray();
  const ok = destino.length === docsProps.length
    && huella([...destino].sort((a, b) => a._id.localeCompare(b._id))) === huella([...docsProps].sort((a, b) => a._id.localeCompare(b._id)));
  const okCfg = !docCfg || huella(await C.findOne({ _id: "global" })) === huella(docCfg);
  if (!ok || !okCfg) fallar("Verificación fallida: el destino no coincide con el origen.");
  console.log(`✔ Verificado: ${destino.length} propietarios y configuración idénticos (huella).`);
} finally {
  await cliente.close();
}
