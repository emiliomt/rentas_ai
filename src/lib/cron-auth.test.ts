import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { tokenValido } = await import("./cron-auth");

describe("tokenValido", () => {
  const secreto = "s".repeat(32);
  it("acepta solo Bearer con el secreto exacto", () => {
    expect(tokenValido(`Bearer ${secreto}`, secreto)).toBe(true);
    expect(tokenValido(`bearer  ${secreto} `, secreto)).toBe(true);
  });
  it("rechaza ausente, mal formado, distinto, vacío o con prefijo/sufijo", () => {
    for (const h of [null, "", "Bearer", "Bearer ", secreto, `Basic ${secreto}`, `Bearer ${secreto}x`, `Bearer x${secreto}`, `Bearer ${secreto.slice(1)}`, "Bearer otro"]) {
      expect(tokenValido(h, secreto), String(h)).toBe(false);
    }
  });
});
