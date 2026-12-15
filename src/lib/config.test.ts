import { describe, expect, it } from "vitest";
import { cabecerasApi, estadoConfig, paginaConfigRota } from "./config";

const bueno = { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "svc", CRON_SECRET: "x".repeat(32), PAYMENT_WEBHOOK_SECRET: "y".repeat(32), LINK_SIGNING_SECRET: "z".repeat(32) };

describe("estadoConfig", () => {
  it("configuración completa", () => {
    expect(estadoConfig(bueno)).toEqual({ ok: true, faltantes: [], invalidas: [], advertencias: [] });
  });
  it("sin variables: lista lo que falta y no está ok", () => {
    const c = estadoConfig({});
    expect(c.ok).toBe(false);
    expect(c.faltantes).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
    expect(c.advertencias).toHaveLength(4);
  });
  it("sin PAYMENT_WEBHOOK_SECRET (o muy corta) solo advierte: el webhook de pagos queda deshabilitado", () => {
    const { PAYMENT_WEBHOOK_SECRET: _omitida, ...sin } = bueno;
    void _omitida;
    for (const env of [sin, { ...sin, PAYMENT_WEBHOOK_SECRET: "corta" }]) {
      const c = estadoConfig(env);
      expect(c.ok).toBe(true);
      expect(c.advertencias.join(" ")).toMatch(/PAYMENT_WEBHOOK_SECRET/);
    }
  });
  it("sin LINK_SIGNING_SECRET solo advierte: el enlace firmado al PDF no se genera", () => {
    const { LINK_SIGNING_SECRET: _o, ...sin } = bueno;
    void _o;
    const c = estadoConfig(sin);
    expect(c.ok).toBe(true);
    expect(c.advertencias.join(" ")).toMatch(/LINK_SIGNING_SECRET/);
  });
  it("URL sin esquema o mal escrita es inválida", () => {
    for (const url of ["abc.supabase.co", "supabase", "ftp://x.co", "   "]) {
      const c = estadoConfig({ ...bueno, NEXT_PUBLIC_SUPABASE_URL: url });
      expect(c.ok, url).toBe(false);
    }
    expect(estadoConfig({ ...bueno, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }).ok).toBe(true);
  });
  it("sin service role ni CRON_SECRET la app arranca (solo advierte)", () => {
    const c = estadoConfig({ NEXT_PUBLIC_SUPABASE_URL: bueno.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: "a" });
    expect(c.ok).toBe(true);
    expect(c.advertencias.join(" ")).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
  });
  it("CRON_SECRET corta es inválida pero no impide arrancar", () => {
    const c = estadoConfig({ ...bueno, CRON_SECRET: "corta" });
    expect(c.invalidas.join(" ")).toMatch(/CRON_SECRET/);
    expect(c.ok).toBe(true);
  });
  it("la página de configuración nunca imprime valores y escapa HTML", () => {
    const html = paginaConfigRota({ ok: false, faltantes: ["NEXT_PUBLIC_SUPABASE_URL"], invalidas: ['X <script>"'], advertencias: [] });
    expect(html).toContain("falta NEXT_PUBLIC_SUPABASE_URL");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("llaves nuevas (sb_…) solo en apikey; llaves clásicas (JWT) también como Bearer", () => {
    expect(cabecerasApi("sb_secret_abc")).toEqual({ apikey: "sb_secret_abc" });
    expect(cabecerasApi("sb_publishable_abc")).toEqual({ apikey: "sb_publishable_abc" });
    expect(cabecerasApi("eyJhbGciOi.payload.firma")).toEqual({ apikey: "eyJhbGciOi.payload.firma", authorization: "Bearer eyJhbGciOi.payload.firma" });
  });
});
