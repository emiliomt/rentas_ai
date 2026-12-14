#!/usr/bin/env node
// Une supabase/migrations/*.sql en UN archivo para pegarlo en el SQL Editor de Supabase (sin instalar el CLI).
//   node scripts/generar-sql.mjs           → escribe supabase/aplicar-en-sql-editor.sql
//   node scripts/generar-sql.mjs --check   → falla (código 1) si el archivo no coincide con las migraciones
// Las migraciones siguen siendo la fuente de verdad; este archivo se regenera, no se edita.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirMigraciones = join(raiz, "supabase", "migrations");
const salida = join(raiz, "supabase", "aplicar-en-sql-editor.sql");

export function construirBundle() {
  const archivos = readdirSync(dirMigraciones).filter((f) => f.endsWith(".sql")).sort();
  // Una transacción POR migración: un valor nuevo de enum (ALTER TYPE … ADD VALUE) no se puede usar en la misma
  // transacción que lo agrega, y una migración posterior sí puede necesitarlo.
  const partes = archivos.map((f) => `-- ---------------------------------------------------------------------------\n-- ${f}\n-- ---------------------------------------------------------------------------\nbegin;\n\n${readFileSync(join(dirMigraciones, f), "utf8").trim()}\n\ncommit;\n`);
  return [
    "-- =============================================================================",
    "-- Anzu Rentas · TODAS las migraciones en un solo archivo (generado; no editar a mano).",
    "-- Pégalo completo en Supabase → SQL Editor y ejecútalo UNA sola vez en un proyecto vacío.",
    "-- Cada migración va en SU PROPIA transacción: si una falla, las anteriores ya quedaron aplicadas y esa no se aplica.",
    "-- Corrige el error y ejecuta desde la migración que falló (copia de ese punto en adelante), NO el archivo completo.",
    "-- NO incluye datos de demostración (seed): en producción no se debe ejecutar.",
    "-- Regenerar: node scripts/generar-sql.mjs",
    "-- =============================================================================",
    "",
    ...partes,
  ].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const esperado = construirBundle();
  if (process.argv.includes("--check")) {
    let actual = "";
    try { actual = readFileSync(salida, "utf8"); } catch { /* no existe */ }
    if (actual !== esperado) {
      console.error("✘ supabase/aplicar-en-sql-editor.sql está desactualizado. Ejecuta: node scripts/generar-sql.mjs");
      process.exit(1);
    }
    console.log("✔ El paquete de SQL coincide con las migraciones.");
  } else {
    writeFileSync(salida, esperado);
    console.log(`✔ ${salida} (${esperado.split("\n").length} líneas)`);
  }
}
