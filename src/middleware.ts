import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { decidirRedireccion, MARCA_CAMBIO_PASSWORD, type Rol } from "@/domain/acceso";
import { estadoConfig, paginaConfigRota, registrarConfigRota } from "@/lib/config";

/**
 * Refresca la sesión de Supabase y aplica el acceso por rol.
 * Defensa en profundidad: los layouts vuelven a validar (requireAdmin/requirePropietario) y RLS decide los datos.
 */
export async function middleware(request: NextRequest) {
  // Sin configuración mínima, Supabase lanzaría una excepción en cada petición (500 opaco). Mejor decir qué falta.
  const cfg = estadoConfig();
  if (!cfg.ok) {
    registrarConfigRota(cfg);
    if (request.nextUrl.pathname === "/api/health") return NextResponse.next(); // el endpoint reporta el detalle
    return new NextResponse(paginaConfigRota(cfg), {
      status: 503,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "60" },
    });
  }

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
    const { data: perfil, error: errPerfil } = await supabase.from("profiles").select("rol").eq("id", user.id).maybeSingle();
    if (errPerfil) {
      // La consulta falló (no es «sin perfil»): no se cierra la sesión por un fallo que puede ser pasajero.
      console.error(`[middleware] no se pudo leer profiles: ${errPerfil.code ?? ""} ${errPerfil.message}`);
      if (pathname === "/login") return response; // evita redirigir en bucle
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "?error=perfil_error";
      return NextResponse.redirect(url);
    }
    rol = (perfil?.rol as Rol | undefined) ?? null;
    if (!rol) {
      console.error(`[middleware] el usuario ${user.id} no tiene fila en public.profiles`);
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

  const debeCambiarPassword = user?.app_metadata?.[MARCA_CAMBIO_PASSWORD] === true;
  const destino = decidirRedireccion(pathname, rol, { debeCambiarPassword });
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
