"use client";

import { useActionState, useState } from "react";
import type { EstadoForm } from "@/lib/crud";

type Accion = (previo: EstadoForm) => Promise<EstadoForm>;

function Boton({ accion, etiqueta, ocupado, confirmar, peligro }: {
  accion: Accion; etiqueta: string; ocupado: string; confirmar?: string; peligro?: boolean;
}) {
  const [estado, ejecutar, pendiente] = useActionState(accion, {} as EstadoForm);
  const [copiado, setCopiado] = useState(false);
  return (
    <form action={ejecutar} onSubmit={(e) => { if (confirmar && !window.confirm(confirmar)) e.preventDefault(); }} className="space-y-2">
      <button type="submit" disabled={pendiente}
        className={`rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-60 ${peligro ? "border-red-300 text-red-700" : "border-anzu-600 bg-anzu-600 text-white"}`}>
        {pendiente ? ocupado : etiqueta}
      </button>
      {estado.mensaje ? (
        <p role={estado.ok ? "status" : "alert"} className={`text-sm ${estado.ok ? "text-green-800" : "text-red-700"}`}>{estado.mensaje}</p>
      ) : null}
      {estado.secreto ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium text-amber-900">Contraseña temporal (se muestra una sola vez):</p>
          <code className="mt-1 block break-all text-base select-all">{estado.secreto}</code>
          <button type="button" className="mt-2 underline" onClick={async () => {
            try { await navigator.clipboard.writeText(estado.secreto!); setCopiado(true); } catch { /* sin permiso de portapapeles */ }
          }}>{copiado ? "Copiada" : "Copiar"}</button>
          <p className="mt-2 text-amber-900">Compártela por un canal privado; el propietario puede cambiarla en «Mi cuenta».</p>
        </div>
      ) : null}
    </form>
  );
}

export function AccesoPortal({ correoAcceso, crear, restablecer, revocar }: {
  correoAcceso: string | null; crear: Accion; restablecer: Accion; revocar: Accion;
}) {
  return (
    <section className="mt-8 rounded-xl border border-stone-200 bg-white p-4">
      <h2 className="font-semibold">Acceso al portal</h2>
      {correoAcceso ? (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-stone-600">Activo. Inicia sesión con <strong>{correoAcceso}</strong>.</p>
          <Boton accion={restablecer} etiqueta="Restablecer contraseña" ocupado="Restableciendo…"
            confirmar="Se generará una contraseña nueva y la anterior dejará de funcionar. ¿Continuar?" />
          <Boton accion={revocar} etiqueta="Revocar acceso" ocupado="Revocando…" peligro
            confirmar="El propietario ya no podrá entrar al portal. ¿Revocar acceso?" />
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-stone-600">Sin acceso. Se creará un usuario con el correo del propietario y una contraseña temporal.</p>
          <Boton accion={crear} etiqueta="Crear acceso" ocupado="Creando…" />
        </div>
      )}
    </section>
  );
}
