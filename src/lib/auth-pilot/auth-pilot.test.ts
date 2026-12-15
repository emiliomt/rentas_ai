import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { verificarCredenciales, type ColeccionUsuarios, type DocUsuario } from "./credenciales";
import { configAuthJs } from "./authjs";

const hash = bcrypt.hashSync("Secreta-12345", 4);
const USUARIOS: DocUsuario[] = [
  { _id: "u1", email: "admin@anzu.mx", hash, rol: "admin", propietarioId: null, nombre: "Admin", activo: true },
  { _id: "u2", email: "dueno@anzu.mx", hash, rol: "propietario", propietarioId: "p1", nombre: "Dueño", activo: true },
  { _id: "u3", email: "baja@anzu.mx", hash, rol: "admin", propietarioId: null, nombre: "Baja", activo: false },
  { _id: "u4", email: "roto@anzu.mx", hash, rol: "propietario", propietarioId: null, nombre: "Roto", activo: true },
];
const col: ColeccionUsuarios = { findOne: async ({ email }) => USUARIOS.find((u) => u.email === email) ?? null };

describe("verificarCredenciales", () => {
  it("acepta credenciales correctas (correo sin importar mayúsculas/espacios)", async () => {
    expect(await verificarCredenciales(col, "  DUENO@anzu.mx ", "Secreta-12345")).toEqual({ id: "u2", email: "dueno@anzu.mx", rol: "propietario", propietarioId: "p1", nombre: "Dueño" });
    expect((await verificarCredenciales(col, "admin@anzu.mx", "Secreta-12345"))?.rol).toBe("admin");
  });
  it("rechaza contraseña errónea, usuario inexistente, inactivo y perfil inconsistente", async () => {
    expect(await verificarCredenciales(col, "admin@anzu.mx", "mala")).toBeNull();
    expect(await verificarCredenciales(col, "nadie@anzu.mx", "Secreta-12345")).toBeNull();
    expect(await verificarCredenciales(col, "baja@anzu.mx", "Secreta-12345")).toBeNull();
    expect(await verificarCredenciales(col, "roto@anzu.mx", "Secreta-12345")).toBeNull();
  });
  it("rechaza entradas no válidas", async () => {
    expect(await verificarCredenciales(col, undefined, "x")).toBeNull();
    expect(await verificarCredenciales(col, "admin@anzu.mx", "")).toBeNull();
    expect(await verificarCredenciales(col, "admin@anzu.mx", "a".repeat(73))).toBeNull();
  });
  it("acepta hashes bcrypt $2a de Supabase", async () => {
    const h2a = hash.replace(/^\$2b\$/, "$2a$");
    const c: ColeccionUsuarios = { findOne: async () => ({ ...USUARIOS[0]!, hash: h2a }) };
    expect(await verificarCredenciales(c, "admin@anzu.mx", "Secreta-12345")).not.toBeNull();
  });
});

describe("configAuthJs", () => {
  it("sesión JWT de 8 h y rol/propietario en el token", () => {
    const cfg = configAuthJs(col);
    expect(cfg.session).toMatchObject({ strategy: "jwt", maxAge: 28800 });
    const token = cfg.callbacks!.jwt!({ token: {}, user: { id: "u2", email: "d", rol: "propietario", propietarioId: "p1", nombre: "D" } } as never) as Record<string, unknown>;
    expect(token).toMatchObject({ uid: "u2", rol: "propietario", propietarioId: "p1" });
    const s = cfg.callbacks!.session!({ session: { user: { email: "d" } }, token } as never) as unknown as { user: Record<string, unknown> };
    expect(s.user).toMatchObject({ id: "u2", rol: "propietario", propietarioId: "p1" });
  });
});
