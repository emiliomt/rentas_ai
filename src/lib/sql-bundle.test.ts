import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("paquete de SQL para el SQL Editor", () => {
  it("coincide con las migraciones (si falla: node scripts/generar-sql.mjs)", () => {
    const r = spawnSync("node", ["scripts/generar-sql.mjs", "--check"], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
