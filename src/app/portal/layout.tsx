import { AppShell } from "@/components/app-shell";
import { requirePropietario } from "@/lib/auth";
import { NAV_PORTAL } from "@/lib/secciones";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const sesion = await requirePropietario(); // además del middleware
  return (
    <AppShell area="portal" titulo="Anzu · Mi portal" nombre={sesion.nombre} nav={NAV_PORTAL}>
      {children}
    </AppShell>
  );
}
