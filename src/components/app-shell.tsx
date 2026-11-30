import Link from "next/link";
import { cerrarSesion } from "@/app/login/actions";
import { NavLink } from "@/components/nav-link";
import type { Seccion } from "@/lib/secciones";

/** Layout móvil primero: barra superior + pestañas inferiores; en ≥md, menú lateral con todo. */
export function AppShell({ area, titulo, nombre, nav, conMas, children }: {
  area: "admin" | "portal"; titulo: string; nombre: string; nav: Seccion[]; conMas?: boolean; children: React.ReactNode;
}) {
  const raiz = `/${area}`;
  const principales = nav.filter((s) => s.principal);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[14rem_1fr]">
      <aside className="hidden border-r border-stone-200 bg-white md:flex md:flex-col">
        <div className="px-5 py-5 text-lg font-semibold text-anzu-700">Anzu Rentas</div>
        <nav className="flex-1 space-y-1 px-3" aria-label="Principal">
          {nav.map((s) => (
            <NavLink key={s.href} href={s.href} raiz={raiz}
              className="block rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100"
              activeClassName="bg-anzu-50 font-medium text-anzu-700">
              {s.etiqueta}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-stone-200 p-4 text-sm">
          <p className="truncate font-medium">{nombre}</p>
          <Link href="/cuenta" className="mt-1 block text-stone-500 underline">Mi cuenta</Link>
          <form action={cerrarSesion}><button className="mt-1 text-stone-500 underline">Cerrar sesión</button></form>
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 md:hidden">
          <span className="font-semibold text-anzu-700">{titulo}</span>
          <span className="flex gap-4 text-sm text-stone-500">
            <Link href="/cuenta">Cuenta</Link>
            <form action={cerrarSesion}><button>Salir</button></form>
          </span>
        </header>

        <main className="flex-1 px-4 py-5 pb-24 md:px-8 md:pb-8">{children}</main>

        <nav aria-label="Principal"
          className="fixed inset-x-0 bottom-0 z-10 flex border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
          {principales.map((s) => (
            <NavLink key={s.href} href={s.href} raiz={raiz}
              className="flex-1 px-1 py-3 text-center text-xs text-stone-600"
              activeClassName="font-semibold text-anzu-700">
              {s.etiqueta}
            </NavLink>
          ))}
          {conMas ? (
            <NavLink href={`${raiz}/mas`} raiz={raiz}
              className="flex-1 px-1 py-3 text-center text-xs text-stone-600" activeClassName="font-semibold text-anzu-700">
              Más
            </NavLink>
          ) : null}
        </nav>
      </div>
    </div>
  );
}
