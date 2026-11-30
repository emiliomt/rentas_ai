/** Limpia texto de búsqueda para usarlo en ilike (sin comodines ni separadores de PostgREST). */
export function termino(q: string | undefined): string | null {
  const t = (q ?? "").replace(/[%_,()*\\]/g, " ").trim().slice(0, 80);
  return t.length ? t : null;
}

export const un = <T,>(rel: T | T[] | null | undefined): T | null => (Array.isArray(rel) ? (rel[0] ?? null) : (rel ?? null));
