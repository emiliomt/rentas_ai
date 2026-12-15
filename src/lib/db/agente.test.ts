import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentePuede, OPERACIONES_AGENTE } from "./agente";

describe("lista blanca del agente", () => {
  it("coincide con los GRANT EXECUTE a `agent` de las migraciones", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const concedidas = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
      for (const linea of readFileSync(join(dir, f), "utf8").split("\n")) {
        const mt = /^grant execute on function public\.(\w+)\(.*\) to ([^;]*\bagent\b[^;]*);/i.exec(linea);
        if (mt) concedidas.add(mt[1]!);
      }
    }
    expect([...concedidas].sort()).toEqual([...OPERACIONES_AGENTE].sort());
  });
  it("niega todo lo demás", () => {
    expect(agentePuede("generate_settlement")).toBe(true);
    for (const op of ["register_payment", "marcar_liquidacion_pagada", "decide_expense_approval", "confirm_payment_proof", "receive_payment_webhook"]) expect(agentePuede(op)).toBe(false);
  });
});
