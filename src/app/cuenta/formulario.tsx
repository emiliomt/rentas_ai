"use client";

import { useActionState } from "react";
import type { EstadoForm } from "@/lib/crud";

export function FormularioPassword({ accion }: { accion: (p: EstadoForm, d: FormData) => Promise<EstadoForm> }) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  const campo = (nombre: "password" | "confirmar", etiqueta: string) => (
    <label className="block text-sm font-medium">
      {etiqueta}
      <input name={nombre} type="password" required minLength={10} autoComplete="new-password"
        aria-invalid={estado.errores?.[nombre] ? true : undefined}
        className="mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-3 text-base" />
      {estado.errores?.[nombre] ? <span role="alert" className="mt-1 block text-xs text-red-700">{estado.errores[nombre]}</span> : null}
    </label>
  );
  return (
    <form action={ejecutar} className="space-y-4">
      {campo("password", "Contraseña nueva")}
      {campo("confirmar", "Repite la contraseña")}
      {estado.mensaje ? (
        <p role={estado.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${estado.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{estado.mensaje}</p>
      ) : null}
      <button type="submit" disabled={pendiente} className="w-full rounded-lg bg-anzu-600 px-4 py-3 text-base font-medium text-white disabled:opacity-60">
        {pendiente ? "Guardando…" : "Cambiar contraseña"}
      </button>
    </form>
  );
}
