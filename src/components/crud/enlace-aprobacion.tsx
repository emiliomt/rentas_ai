"use client";

import { useActionState } from "react";
import { BotonCopiar } from "@/app/admin/recordatorios/copiar";

export type EstadoEnlace = { ok?: boolean; mensaje?: string; texto?: string; enlace?: string };

/** Genera el enlace de aprobación (se muestra una sola vez) y deja el mensaje listo para copiar; no se envía nada. */
export function GenerarEnlaceAprobacion({ accion, etiqueta }: { accion: (previo: EstadoEnlace) => Promise<EstadoEnlace>; etiqueta: string }) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoEnlace);
  return (
    <div>
      <form action={ejecutar}>
        <button type="submit" disabled={pendiente} className="rounded-lg bg-anzu-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
          {pendiente ? "Generando…" : etiqueta}
        </button>
      </form>
      {estado.mensaje ? <p role={estado.ok ? "status" : "alert"} className={`mt-2 text-sm ${estado.ok ? "text-green-700" : "text-red-700"}`}>{estado.mensaje}</p> : null}
      {estado.texto ? (
        <div className="mt-3 space-y-2">
          <textarea readOnly value={estado.texto} rows={5} aria-label="Mensaje para el propietario" data-testid="mensaje-aprobacion"
            className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm" />
          <BotonCopiar texto={estado.texto} />
          <p className="text-xs text-stone-500">Se muestra una sola vez. Cópialo y envíalo tú por el canal que prefieras: la app no manda nada.</p>
        </div>
      ) : null}
    </div>
  );
}
