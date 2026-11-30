"use client";

import { useActionState } from "react";
import type { EstadoForm } from "@/lib/crud";

export function BotonEliminar({ accion, confirmar, etiqueta = "Eliminar" }: {
  accion: (previo: EstadoForm, datos: FormData) => Promise<EstadoForm>;
  confirmar: string;
  etiqueta?: string;
}) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  return (
    <form action={ejecutar} onSubmit={(e) => { if (!window.confirm(confirmar)) e.preventDefault(); }}>
      <button type="submit" disabled={pendiente}
        className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-60">
        {pendiente ? "Eliminando…" : etiqueta}
      </button>
      {estado.mensaje ? <p role="alert" className="mt-2 text-sm text-red-700">{estado.mensaje}</p> : null}
    </form>
  );
}
