/** Navegación por área. `principal` = va en la barra inferior del celular. */
export type Seccion = { href: string; etiqueta: string; principal?: boolean };

export const NAV_ADMIN: Seccion[] = [
  { href: "/admin", etiqueta: "Resumen", principal: true },
  { href: "/admin/cobranza", etiqueta: "Cobranza", principal: true },
  { href: "/admin/gastos", etiqueta: "Gastos", principal: true },
  { href: "/admin/incidencias", etiqueta: "Incidencias", principal: true },
  { href: "/admin/recordatorios", etiqueta: "Mensajes" },
  { href: "/admin/liquidaciones", etiqueta: "Liquidaciones" },
  { href: "/admin/propietarios", etiqueta: "Propietarios" },
  { href: "/admin/propiedades", etiqueta: "Propiedades" },
  { href: "/admin/colocacion", etiqueta: "Colocación" },
  { href: "/admin/unidades", etiqueta: "Unidades" },
  { href: "/admin/inquilinos", etiqueta: "Inquilinos" },
  { href: "/admin/contratos", etiqueta: "Contratos" },
  { href: "/admin/configuracion", etiqueta: "Configuración" },
];

export const NAV_PORTAL: Seccion[] = [
  { href: "/portal", etiqueta: "Mis unidades", principal: true },
  { href: "/portal/pagos", etiqueta: "Pagos", principal: true },
  { href: "/portal/gastos", etiqueta: "Gastos", principal: true },
  { href: "/portal/incidencias", etiqueta: "Incidencias", principal: true },
  { href: "/portal/liquidaciones", etiqueta: "Liquidaciones", principal: true },
];
