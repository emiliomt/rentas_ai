/** Dinero: la base guarda numeric(12,2); el cálculo se hace en centavos enteros. */
const fmt = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

export const aCentavos = (monto: number | string): number => Math.round(Number(monto) * 100);
export const deCentavos = (centavos: number): number => centavos / 100;

/** 1234.5 → "$1,234.50" */
export const formatMXN = (monto: number | string): string => fmt.format(Number(monto));
