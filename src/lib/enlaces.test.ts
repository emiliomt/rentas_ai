import { describe, expect, it } from "vitest";
import { crearEnlaceEstadoCuenta, secretoEnlaces, verificarEnlaceEstadoCuenta } from "./enlaces";

const S = "secreto-de-prueba-0123456789";
const ID = "a1000000-0000-4000-8000-000000000001";
const AHORA = Date.UTC(2026, 11, 20);

describe("enlaces firmados al estado de cuenta", () => {
  it("ida y vuelta", () => {
    expect(verificarEnlaceEstadoCuenta(S, crearEnlaceEstadoCuenta(S, ID, AHORA), AHORA + 1000)).toBe(ID);
  });
  it("vence a los 30 días", () => {
    const t = crearEnlaceEstadoCuenta(S, ID, AHORA);
    expect(verificarEnlaceEstadoCuenta(S, t, AHORA + 29 * 86_400_000)).toBe(ID);
    expect(verificarEnlaceEstadoCuenta(S, t, AHORA + 31 * 86_400_000)).toBeNull();
  });
  it("rechaza firma ajena, id alterado, expiración alterada y basura", () => {
    const t = crearEnlaceEstadoCuenta(S, ID, AHORA);
    expect(verificarEnlaceEstadoCuenta("otro-secreto-0123456789", t, AHORA)).toBeNull();
    expect(verificarEnlaceEstadoCuenta(S, t.replace(ID, "a1000000-0000-4000-8000-000000000002"), AHORA)).toBeNull();
    const [id, exp, firma] = t.split(".");
    expect(verificarEnlaceEstadoCuenta(S, `${id}.${Number(exp) + 99999}.${firma}`, AHORA)).toBeNull();
    for (const x of ["", "x", "a.b.c", `${id}.${exp}.`, `${id}.${exp}.${"A".repeat(43)}`]) expect(verificarEnlaceEstadoCuenta(S, x, AHORA)).toBeNull();
  });
  it("secretoEnlaces exige 16 caracteres", () => {
    expect(secretoEnlaces({})).toBeNull();
    expect(secretoEnlaces({ LINK_SIGNING_SECRET: "corta" })).toBeNull();
    expect(secretoEnlaces({ LINK_SIGNING_SECRET: S })).toBe(S);
  });
});
