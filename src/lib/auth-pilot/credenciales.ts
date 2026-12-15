import bcrypt from "bcryptjs";
import type { Rol } from "@/domain/acceso";

/** Documento de la colección `usuarios` (Mongo). El hash es bcrypt ($2a/$2b), compatible con los de Supabase Auth. */
export type DocUsuario = {
  _id: string; email: string; hash: string; rol: Rol; propietarioId: string | null; nombre: string; activo: boolean;
};
export interface ColeccionUsuarios { findOne(filtro: { email: string }): Promise<DocUsuario | null> }

export type SesionAuth = { id: string; email: string; rol: Rol; propietarioId: string | null; nombre: string };

// Hash de relleno: se compara aunque el usuario no exista para no filtrar por tiempo qué correos están registrados.
const HASH_RELLENO = bcrypt.hashSync("relleno-sin-uso", 10);

/** Valida correo + contraseña. Devuelve null ante cualquier fallo (mismo resultado exista o no el usuario). */
export async function verificarCredenciales(usuarios: ColeccionUsuarios, email: unknown, password: unknown): Promise<SesionAuth | null> {
  if (typeof email !== "string" || typeof password !== "string") return null;
  const correo = email.trim().toLowerCase();
  if (!correo || password.length === 0 || password.length > 72) return null;
  const u = await usuarios.findOne({ email: correo });
  const coincide = await bcrypt.compare(password, u?.hash ?? HASH_RELLENO);
  if (!u || !coincide || !u.activo) return null;
  if (u.rol === "propietario" && !u.propietarioId) return null; // perfil inconsistente: no se abre sesión
  return { id: u._id, email: u.email, rol: u.rol, propietarioId: u.propietarioId, nombre: u.nombre };
}
