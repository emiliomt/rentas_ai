import Link from "next/link";
import { NAV_ADMIN } from "@/lib/secciones";

export const metadata = { title: "Más" };

export default function MasPage() {
  return (
    <div>
      <h1 className="text-xl font-semibold">Todas las secciones</h1>
      <ul className="mt-4 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
        {NAV_ADMIN.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="block px-4 py-3 text-base">{s.etiqueta}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
