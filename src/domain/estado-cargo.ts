export type EstadoCargoCalculado = "pendiente" | "pagado" | "parcial" | "vencido";

/** Suma días a una fecha ISO (YYYY-MM-DD) sin zonas horarias. */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Espejo exacto de public.calcular_estado_cargo (montos en centavos). Orden: pagado > vencido > parcial > pendiente. */
export function calcularEstadoCargo(montoC: number, pagadoC: number, vence: string, diasGracia: number, hoy: string): EstadoCargoCalculado {
  if (pagadoC >= montoC) return "pagado";
  if (hoy > sumarDias(vence, diasGracia)) return "vencido";
  if (pagadoC > 0) return "parcial";
  return "pendiente";
}
