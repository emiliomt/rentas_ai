"use client";

import { useActionState } from "react";
import type { EstadoForm } from "@/lib/crud";

type Accion = (previo: EstadoForm, datos: FormData) => Promise<EstadoForm>;
const Mensaje = ({ e }: { e: EstadoForm }) =>
  e.mensaje ? <p role={e.ok ? "status" : "alert"} className={`mt-1 text-sm ${e.ok ? "text-green-700" : "text-red-700"}`}>{e.mensaje}</p> : null;

/** Botón de una sola acción (p. ej. «Confirmar pago»), con confirmación. */
export function BotonAccion({ accion, etiqueta, confirmar }: { accion: Accion; etiqueta: string; confirmar?: string }) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  return (
    <form action={ejecutar} onSubmit={(e) => { if (confirmar && !window.confirm(confirmar)) e.preventDefault(); }}>
      <button type="submit" disabled={pendiente} className="rounded-lg bg-anzu-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pendiente ? "Guardando…" : etiqueta}
      </button>
      <Mensaje e={estado} />
    </form>
  );
}

/** Acción que pide un motivo (rechazar, descartar). */
export function FormularioMotivo({ accion, etiqueta, placeholder = "Motivo" }: { accion: Accion; etiqueta: string; placeholder?: string }) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  return (
    <form action={ejecutar} className="flex flex-wrap items-start gap-2">
      <input name="motivo" required maxLength={500} placeholder={placeholder} aria-label={placeholder}
        className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm" />
      <button type="submit" disabled={pendiente} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-60">
        {pendiente ? "Guardando…" : etiqueta}
      </button>
      <div className="w-full"><Mensaje e={estado} /></div>
    </form>
  );
}

/** Aplica un pago pendiente a uno de los cargos con saldo. */
export function FormularioConciliar({ accion, cargos }: { accion: Accion; cargos: { valor: string; etiqueta: string }[] }) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  return (
    <form action={ejecutar} className="flex flex-wrap items-start gap-2">
      <select name="cargo_id" required defaultValue="" aria-label="Cargo al que corresponde" className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
        <option value="">Aplicar a un cargo…</option>
        {cargos.map((c) => <option key={c.valor} value={c.valor}>{c.etiqueta}</option>)}
      </select>
      <button type="submit" disabled={pendiente || cargos.length === 0} className="rounded-lg bg-anzu-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pendiente ? "Guardando…" : "Aplicar"}
      </button>
      <div className="w-full"><Mensaje e={estado} /></div>
    </form>
  );
}
