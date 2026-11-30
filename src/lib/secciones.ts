/** Navegación por área. `paso` = en qué paso de la entrega se construye la pantalla. */
export type Seccion = { href: string; etiqueta: string; paso: number; principal?: boolean };

export const NAV_ADMIN: Seccion[] = [
  { href: "/admin", etiqueta: "Resumen", paso: 4, principal: true },
  { href: "/admin/cobranza", etiqueta: "Cobranza", paso: 4, principal: true },
  { href: "/admin/gastos", etiqueta: "Gastos", paso: 4, principal: true },
  { href: "/admin/incidencias", etiqueta: "Incidencias", paso: 4, principal: true },
  { href: "/admin/liquidaciones", etiqueta: "Liquidaciones", paso: 5 },
  { href: "/admin/propietarios", etiqueta: "Propietarios", paso: 3 },
  { href: "/admin/propiedades", etiqueta: "Propiedades", paso: 3 },
  { href: "/admin/unidades", etiqueta: "Unidades", paso: 3 },
  { href: "/admin/inquilinos", etiqueta: "Inquilinos", paso: 3 },
  { href: "/admin/contratos", etiqueta: "Contratos", paso: 3 },
];

export const NAV_PORTAL: Seccion[] = [
  { href: "/portal", etiqueta: "Mis unidades", paso: 6, principal: true },
  { href: "/portal/pagos", etiqueta: "Pagos", paso: 6, principal: true },
  { href: "/portal/gastos", etiqueta: "Gastos", paso: 6, principal: true },
  { href: "/portal/incidencias", etiqueta: "Incidencias", paso: 6, principal: true },
  { href: "/portal/liquidaciones", etiqueta: "Liquidaciones", paso: 6, principal: true },
];

export function buscarSeccion(nav: Seccion[], area: "admin" | "portal", slug: string[]) {
  return nav.find((s) => s.href === `/${area}/${slug.join("/")}`);
}
