import { AppShell } from "@/components/app-shell";
import { requireAdmin } from "@/lib/auth";
import { NAV_ADMIN } from "@/lib/secciones";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const sesion = await requireAdmin(); // además del middleware
  return (
    <AppShell area="admin" titulo="Anzu · Admin" nombre={sesion.nombre} nav={NAV_ADMIN} conMas>
      {children}
    </AppShell>
  );
}
