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

/** Primera letra en mayúscula, sin tocar el resto ("diciembre de 2026" → "Diciembre de 2026"). */
export const capitalizar = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** Primer día del mes de una fecha ISO. */
export const primerDiaMes = (iso: string): string => iso.slice(0, 8) + "01";

/** Días enteros entre dos fechas ISO (b − a). */
export const diasEntre = (a: string, b: string): number => Math.round((aUTC(b).getTime() - aUTC(a).getTime()) / 86_400_000);

/** Suma meses a una fecha ISO conservando el día 1 (útil para periodos). "2026-12-01" + 1 → "2027-01-01". */
export function sumarMeses(iso: string, n: number): string {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

/** "2026-03" → "2026-03-01"; cualquier otra cosa → null. */
export function mesDeParametro(valor: string | undefined): string | null {
  if (!valor || !/^\d{4}-(0[1-9]|1[0-2])$/.test(valor)) return null;
  return `${valor}-01`;
}

/** Último día del mes como ISO. */
export function finDeMes(iso: string): string {
  const siguiente = sumarMeses(primerDiaMes(iso), 1);
  const [y, m] = siguiente.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

/** Suma días a una fecha ISO. */
export function sumarDias(iso: string, dias: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}
