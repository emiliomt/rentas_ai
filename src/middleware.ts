import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { decidirRedireccion, type Rol } from "@/domain/acceso";

/**
 * Refresca la sesión de Supabase y aplica el acceso por rol.
 * Defensa en profundidad: los layouts vuelven a validar (requireAdmin/requirePropietario) y RLS decide los datos.
 */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(toSet) {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { pathname } = request.nextUrl;
  const { data: { user } } = await supabase.auth.getUser(); // valida el JWT contra Auth (no solo la cookie)

  let rol: Rol | null = null;
  if (user) {
    const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", user.id).maybeSingle();
    rol = (perfil?.rol as Rol | undefined) ?? null;
    if (!rol) {
      // Usuario de Auth sin perfil: no tiene acceso a nada. Cierra sesión y avisa.
      await supabase.auth.signOut();
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "?error=sin_perfil";
      const redirect = NextResponse.redirect(url);
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }

  const destino = decidirRedireccion(pathname, rol);
  if (destino) {
    const redirect = NextResponse.redirect(new URL(destino, request.url));
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c)); // conserva cookies refrescadas
    return redirect;
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|webmanifest)$).*)"],
};
