"use client";

import { useState } from "react";

/** Copia el texto del recordatorio al portapapeles (con alternativa para navegadores sin permiso). */
export function BotonCopiar({ texto }: { texto: string }) {
  const [estado, setEstado] = useState<"idle" | "ok" | "error">("idle");
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setEstado("ok");
    } catch {
      try { // alternativa: textarea temporal
        const t = document.createElement("textarea");
        t.value = texto; t.style.position = "fixed"; t.style.opacity = "0";
        document.body.appendChild(t); t.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(t);
        setEstado(ok ? "ok" : "error");
      } catch { setEstado("error"); }
    }
    setTimeout(() => setEstado("idle"), 2500);
  }
  return (
    <button type="button" onClick={copiar} className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium">
      {estado === "ok" ? "Copiado ✓" : estado === "error" ? "No se pudo copiar" : "Copiar texto"}
    </button>
  );
}
