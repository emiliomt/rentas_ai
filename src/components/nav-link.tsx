"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, raiz, className, activeClassName, children }: {
  href: string; raiz: string; className: string; activeClassName: string; children: React.ReactNode;
}) {
  const pathname = usePathname();
  const activo = href === raiz ? pathname === raiz : pathname === href || pathname.startsWith(href + "/");
  return (
    <Link href={href} aria-current={activo ? "page" : undefined} className={`${className} ${activo ? activeClassName : ""}`}>
      {children}
    </Link>
  );
}
