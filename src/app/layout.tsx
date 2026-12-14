import type { Metadata, Viewport } from "next";
import "./globals.css";
import { DM_Sans, Outfit } from "next/font/google";
import { cn } from "@/lib/utils";

const outfitHeading = Outfit({subsets:['latin'],variable:'--font-heading'});

const dmSans = DM_Sans({subsets:['latin'],variable:'--font-sans'});

export const metadata: Metadata = {
  title: { default: "Anzu Rentas", template: "%s · Anzu Rentas" },
  description: "Administración de propiedades en renta",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1f6b4f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-MX" className={cn("font-sans", dmSans.variable, outfitHeading.variable)}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
