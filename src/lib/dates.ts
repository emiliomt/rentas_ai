/** Fechas de negocio en America/Monterrey. Las columnas `date` viajan como "YYYY-MM-DD" (sin zona). */
export const TZ = "America/Monterrey";

/** Hoy en Monterrey como "YYYY-MM-DD" (independiente de la zona del servidor). */
export function hoyMx(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

const aUTC = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};

/** "2026-03-05" → "5 mar 2026" */
export function formatFecha(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .format(aUTC(iso)).replace(/\./g, "");
}

/** "2026-03-01" → "marzo de 2026" */
export function formatPeriodo(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" }).format(aUTC(iso));
}

/** Primer día del mes de una fecha ISO. */
export const primerDiaMes = (iso: string): string => iso.slice(0, 8) + "01";

/** Días enteros entre dos fechas ISO (b − a). */
export const diasEntre = (a: string, b: string): number => Math.round((aUTC(b).getTime() - aUTC(a).getTime()) / 86_400_000);
