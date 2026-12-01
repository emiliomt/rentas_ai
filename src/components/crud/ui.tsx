import Link from "next/link";
import { capitalizar } from "@/lib/dates";

export function Encabezado({ titulo, accionHref, accionEtiqueta, volverHref }: {
  titulo: string; accionHref?: string; accionEtiqueta?: string; volverHref?: string;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        {volverHref ? <Link href={volverHref} className="text-sm text-stone-500">← Volver</Link> : null}
        <h1 className="truncate text-xl font-semibold">{titulo}</h1>
      </div>
      {accionHref ? (
        <Link href={accionHref} className="shrink-0 rounded-lg bg-anzu-600 px-4 py-2.5 text-sm font-medium text-white">
          {accionEtiqueta ?? "Nuevo"}
        </Link>
      ) : null}
    </div>
  );
}

const TONOS = {
  gris: "bg-stone-100 text-stone-700",
  verde: "bg-green-100 text-green-800",
  ambar: "bg-amber-100 text-amber-800",
  rojo: "bg-red-100 text-red-800",
  azul: "bg-sky-100 text-sky-800",
} as const;

export function Insignia({ tono = "gris", children }: { tono?: keyof typeof TONOS; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${TONOS[tono]}`}>{children}</span>;
}

export function ListaVacia({ mensaje, href, etiqueta }: { mensaje: string; href: string; etiqueta: string }) {
  return (
    <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center">
      <p className="text-stone-600">{mensaje}</p>
      <Link href={href} className="mt-3 inline-block rounded-lg bg-anzu-600 px-4 py-2.5 text-sm font-medium text-white">{etiqueta}</Link>
    </div>
  );
}

export function Lista({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">{children}</ul>;
}

export function ItemLista({ href, titulo, subtitulo, derecha }: {
  href: string; titulo: React.ReactNode; subtitulo?: React.ReactNode; derecha?: React.ReactNode;
}) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-4 py-3 active:bg-stone-50">
        <span className="min-w-0">
          <span className="block truncate font-medium">{titulo}</span>
          {subtitulo ? <span className="block truncate text-sm text-stone-500">{subtitulo}</span> : null}
        </span>
        {derecha ? <span className="shrink-0 text-right text-sm">{derecha}</span> : null}
      </Link>
    </li>
  );
}

export function Buscador({ q, placeholder }: { q?: string; placeholder: string }) {
  return (
    <form className="mb-4" role="search">
      <input name="q" defaultValue={q} placeholder={placeholder} type="search"
        className="block w-full rounded-lg border border-stone-300 bg-white px-3 py-3 text-base" />
    </form>
  );
}

/** Filtros tipo pestaña por query string (?estado=…). */
export function Filtros({ base, param, actual, opciones, etiquetaTodos = "Todos", extra = "" }: {
  base: string; param: string; actual?: string; opciones: { valor: string; etiqueta: string }[];
  /** Texto del primer chip (el valor por defecto, sin parámetro). */
  etiquetaTodos?: string;
  /** Otros parámetros a conservar, ya con formato "&mes=2026-12". */
  extra?: string;
}) {
  const todos = [{ valor: "", etiqueta: etiquetaTodos }, ...opciones];
  return (
    <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist">
      {todos.map((o) => {
        const activo = (actual ?? "") === o.valor;
        return (
          <Link key={o.valor} href={o.valor ? `${base}?${param}=${o.valor}${extra}` : extra ? `${base}?${extra.slice(1)}` : base} role="tab" aria-selected={activo}
            className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm ${activo ? "border-anzu-600 bg-anzu-50 font-medium text-anzu-700" : "border-stone-300 bg-white text-stone-700"}`}>
            {o.etiqueta}
          </Link>
        );
      })}
    </div>
  );
}

export function Aviso({ tono = "ambar", children }: { tono?: "ambar" | "azul"; children: React.ReactNode }) {
  const c = tono === "azul" ? "bg-sky-50 text-sky-900" : "bg-amber-50 text-amber-900";
  return <p className={`mb-4 rounded-lg px-3 py-2 text-sm ${c}`}>{children}</p>;
}

/** Mensaje de éxito tras una redirección (?ok=clave). */
export function Flash({ clave, mensajes }: { clave?: string; mensajes: Record<string, string> }) {
  const texto = clave ? mensajes[clave] : undefined;
  return texto ? <p role="status" className="mb-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{texto}</p> : null;
}

/** ← mes anterior · «diciembre de 2026» · mes siguiente →  (conserva otros parámetros en `extra`). */
export function SelectorMes({ base, mes, anterior, siguiente, etiqueta, extra = "" }: {
  base: string; mes: string; anterior: string; siguiente: string; etiqueta: string; extra?: string;
}) {
  const href = (m: string) => `${base}?mes=${m.slice(0, 7)}${extra}`;
  return (
    <nav aria-label="Mes" data-mes={mes} className="mb-4 flex items-center justify-between rounded-xl border border-stone-200 bg-white">
      <Link href={href(anterior)} aria-label="Mes anterior" className="px-4 py-3 text-lg">←</Link>
      <span className="font-medium">{capitalizar(etiqueta)}</span>
      <Link href={href(siguiente)} aria-label="Mes siguiente" className="px-4 py-3 text-lg">→</Link>
    </nav>
  );
}
