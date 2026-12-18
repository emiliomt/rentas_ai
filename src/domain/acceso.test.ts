import { describe, expect, it } from "vitest";
import { decidirRedireccion, esRutaPublica, rutaSegura } from "./acceso";

describe("contraseña temporal sin cambiar", () => {
  const f = { debeCambiarPassword: true };
  it("manda todo a /cuenta?forzar=1 salvo /cuenta", () => {
    for (const rol of ["admin", "propietario"] as const) {
      expect(decidirRedireccion("/portal", rol, f)).toBe("/cuenta?forzar=1");
      expect(decidirRedireccion("/portal/pagos", rol, f)).toBe("/cuenta?forzar=1");
      expect(decidirRedireccion("/admin/cobranza", rol, f)).toBe("/cuenta?forzar=1");
      expect(decidirRedireccion("/", rol, f)).toBe("/cuenta?forzar=1");
      expect(decidirRedireccion("/login", rol, f)).toBe("/cuenta?forzar=1");
      expect(decidirRedireccion("/cuenta", rol, f)).toBeNull();
    }
  });
  it("no bloquea los enlaces y APIs públicos", () => {
    expect(decidirRedireccion("/aprobar/abc", "propietario", f)).toBeNull();
    expect(decidirRedireccion("/api/estado-cuenta/abc", "propietario", f)).toBeNull();
    expect(decidirRedireccion("/api/health", "propietario", f)).toBeNull();
  });
  it("una ruta que solo empieza igual que /cuenta sí se redirige", () => {
    expect(decidirRedireccion("/cuenta-falsa", "propietario", f)).toBe("/cuenta?forzar=1");
  });
  it("sin la marca el comportamiento no cambia", () => {
    expect(decidirRedireccion("/portal", "propietario", { debeCambiarPassword: false })).toBeNull();
    expect(decidirRedireccion("/portal", "propietario")).toBeNull();
  });
});

describe("decidirRedireccion", () => {
  it("sin sesión: /admin y /portal van a login con next", () => {
    expect(decidirRedireccion("/admin/cobranza", null)).toBe("/login?next=%2Fadmin%2Fcobranza");
    expect(decidirRedireccion("/portal", null)).toBe("/login?next=%2Fportal");
    expect(decidirRedireccion("/", null)).toBe("/login");
  });
  it("sin sesión: login y cron son públicos", () => {
    expect(decidirRedireccion("/login", null)).toBeNull();
    expect(decidirRedireccion("/api/cron/generar-cargos", null)).toBeNull();
    expect(decidirRedireccion("/api/webhooks/pagos", null)).toBeNull(); // se protege con la firma del proveedor
    expect(decidirRedireccion("/api/webhooks-falso", null)).not.toBeNull();
    expect(decidirRedireccion("/aprobar/abc", null)).toBeNull(); // enlace de aprobación de un solo uso
    expect(decidirRedireccion("/api/estado-cuenta/abc", null)).toBeNull(); // enlace firmado al PDF
    expect(decidirRedireccion("/aprobarx", null)).not.toBeNull();
    expect(decidirRedireccion("/api/health", null)).toBeNull();
  });
  it("/cuenta exige sesión pero es accesible para ambos roles", () => {
    expect(decidirRedireccion("/cuenta", null)).toBe("/login?next=%2Fcuenta");
    expect(decidirRedireccion("/cuenta", "admin")).toBeNull();
    expect(decidirRedireccion("/cuenta", "propietario")).toBeNull();
  });
  it("no trata como pública una ruta que solo empieza igual", () => {
    expect(esRutaPublica("/login-falso")).toBe(false);
    expect(esRutaPublica("/api/cronos")).toBe(false);
  });
  it("admin: / y /login → /admin; /portal → /admin; /admin pasa", () => {
    expect(decidirRedireccion("/", "admin")).toBe("/admin");
    expect(decidirRedireccion("/login", "admin")).toBe("/admin");
    expect(decidirRedireccion("/portal/unidades", "admin")).toBe("/admin");
    expect(decidirRedireccion("/admin/gastos", "admin")).toBeNull();
  });
  it("propietario: nunca entra a /admin", () => {
    expect(decidirRedireccion("/admin", "propietario")).toBe("/portal");
    expect(decidirRedireccion("/admin/liquidaciones/123", "propietario")).toBe("/portal");
    expect(decidirRedireccion("/portal/gastos", "propietario")).toBeNull();
    expect(decidirRedireccion("/", "propietario")).toBe("/portal");
  });
});

describe("rutaSegura", () => {
  it("respeta next válido del área del rol", () => {
    expect(rutaSegura("/admin/cobranza?mes=2026-03", "admin")).toBe("/admin/cobranza?mes=2026-03");
    expect(rutaSegura("/portal/pagos", "propietario")).toBe("/portal/pagos");
  });
  it("rechaza externos, protocolo-relativos y áreas ajenas", () => {
    expect(rutaSegura("https://evil.com", "admin")).toBe("/admin");
    expect(rutaSegura("//evil.com", "admin")).toBe("/admin");
    expect(rutaSegura("/\\evil.com", "admin")).toBe("/admin");
    expect(rutaSegura("/admin/gastos", "propietario")).toBe("/portal");
    expect(rutaSegura("/login", "admin")).toBe("/admin");
    expect(rutaSegura(null, "propietario")).toBe("/portal");
  });
});
