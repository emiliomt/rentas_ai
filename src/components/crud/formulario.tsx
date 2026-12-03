"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { EstadoForm } from "@/lib/crud";
import type { Campo } from "./tipos";

const base = "mt-1 block w-full rounded-lg border bg-white px-3 py-3 text-base disabled:bg-stone-100 disabled:text-stone-600";

export function FormularioCrud({ campos, valores = {}, accion, guardar = "Guardar", cancelarHref, prefijoId = "campo" }: {
  campos: Campo[];
  valores?: Record<string, string>;
  accion: (previo: EstadoForm, datos: FormData) => Promise<EstadoForm>;
  guardar?: string;
  cancelarHref: string;
  /** Prefijo de los id de los campos; cámbialo si la página tiene más de un formulario. */
  prefijoId?: string;
}) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  const v = { ...valores, ...estado.valores };
  const errores = estado.errores ?? {};
  // Remonta los campos cuando el servidor devuelve valores, para que muestren lo capturado.
  const clave = estado.valores ? JSON.stringify(estado.valores) : "inicial";

  return (
    <form action={ejecutar} className="space-y-4" noValidate={false}>
      <div key={clave} className="grid gap-4 sm:grid-cols-2">
        {campos.map((c) => {
          const error = errores[c.nombre];
          const id = `${prefijoId}-${c.nombre}`;
          const comun = {
            id, name: c.soloLectura ? undefined : c.nombre, required: c.requerido, disabled: c.soloLectura,
            "aria-invalid": error ? true : undefined, "aria-describedby": error ? `${id}-error` : undefined,
          } as const;
          const borde = error ? "border-red-500" : "border-stone-300";
          return (
            <div key={c.nombre} className={c.mitad ? "" : "sm:col-span-2"}>
              {c.tipo === "checkbox" ? (
                <label className="flex items-center gap-3 py-2 text-sm font-medium">
                  <input type="checkbox" {...comun} defaultChecked={v[c.nombre] === "on" || v[c.nombre] === "true"} className="size-5" />
                  {c.etiqueta}
                </label>
              ) : (
                <label htmlFor={id} className="block text-sm font-medium">
                  {c.etiqueta}{c.requerido ? <span className="text-red-600"> *</span> : null}
                  {c.tipo === "select" ? (
                    <select {...comun} defaultValue={v[c.nombre] ?? ""} className={`${base} ${borde}`}>
                      <option value="">Selecciona…</option>
                      {c.opciones?.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
                    </select>
                  ) : c.tipo === "textarea" ? (
                    <textarea {...comun} rows={3} defaultValue={v[c.nombre] ?? ""} className={`${base} ${borde}`} />
                  ) : c.tipo === "file" ? (
                    <input type="file" {...comun} accept={c.accept} multiple={c.multiple} className={`${base} ${borde} file:mr-3 file:rounded-md file:border-0 file:bg-stone-100 file:px-3 file:py-1`} />
                  ) : (
                    <input type={c.tipo} {...comun} defaultValue={v[c.nombre] ?? ""} step={c.paso} min={c.min} max={c.max}
                      inputMode={c.inputMode} autoComplete={c.autoComplete ?? "off"} className={`${base} ${borde}`} />
                  )}
                </label>
              )}
              {c.ayuda ? <p className="mt-1 text-xs text-stone-500">{c.ayuda}</p> : null}
              {error ? <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-700">{error}</p> : null}
            </div>
          );
        })}
      </div>

      {estado.mensaje ? (
        <p role={estado.ok ? "status" : "alert"}
          className={`rounded-lg px-3 py-2 text-sm ${estado.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>
          {estado.mensaje}
        </p>
      ) : null}

      <div className="flex gap-3">
        <button type="submit" disabled={pendiente}
          className="flex-1 rounded-lg bg-anzu-600 px-4 py-3 text-base font-medium text-white disabled:opacity-60 sm:flex-none">
          {pendiente ? "Guardando…" : guardar}
        </button>
        <Link href={cancelarHref} className="rounded-lg border border-stone-300 bg-white px-4 py-3 text-base">Cancelar</Link>
      </div>
    </form>
  );
}
