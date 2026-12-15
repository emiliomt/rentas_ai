import type { NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { verificarCredenciales, type ColeccionUsuarios, type SesionAuth } from "./credenciales";
import type { Rol } from "@/domain/acceso";

/**
 * Configuración de Auth.js v5 del piloto (NO montada en ninguna ruta: el login actual sigue siendo Supabase Auth).
 * Sesión JWT (sin tabla de sesiones), 8 h; rol y propietarioId viajan en el token y se leen siempre del servidor.
 * Para activarla: crear `src/auth.ts` con `NextAuth(configAuthJs(usuarios))` y ruta `app/api/auth/[...nextauth]`.
 * Requiere AUTH_SECRET (≥32 caracteres) en el servidor.
 */
export function configAuthJs(usuarios: ColeccionUsuarios): NextAuthConfig {
  return {
    session: { strategy: "jwt", maxAge: 60 * 60 * 8 },
    pages: { signIn: "/login" },
    providers: [
      Credentials({
        credentials: { email: {}, password: {} },
        authorize: async (c) => verificarCredenciales(usuarios, c?.email, c?.password),
      }),
    ],
    callbacks: {
      jwt({ token, user }) {
        if (user) {
          const u = user as unknown as SesionAuth;
          token.uid = u.id; token.rol = u.rol; token.propietarioId = u.propietarioId; token.nombre = u.nombre;
        }
        return token;
      },
      session({ session, token }) {
        const s = session as unknown as { user: Record<string, unknown> };
        s.user = { ...s.user, id: token.uid, rol: token.rol as Rol, propietarioId: token.propietarioId ?? null, nombre: token.nombre };
        return session;
      },
    },
  };
}
