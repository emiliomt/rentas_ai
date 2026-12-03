import type { Metadata } from "next";
import { iniciarSesion } from "./actions";

export const metadata: Metadata = { title: "Iniciar sesión" };

const MENSAJES: Record<string, string> = {
  credenciales: "Correo o contraseña incorrectos.",
  datos: "Revisa el correo y la contraseña.",
  sin_perfil: "Tu usuario aún no tiene acceso. Contacta a Anzu.",
  perfil_error: "No pudimos verificar tu acceso por un problema del sistema. Intenta de nuevo; si sigue igual, avisa a Anzu.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const mensaje = error ? MENSAJES[error] : undefined;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-semibold text-anzu-700">Anzu Rentas</h1>
      <p className="mt-1 text-sm text-stone-600">Inicia sesión para continuar</p>

      <form action={iniciarSesion} className="mt-8 space-y-4">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <label className="block text-sm font-medium">
          Correo
          <input name="email" type="email" required autoComplete="email" inputMode="email"
            className="mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-3 text-base" />
        </label>
        <label className="block text-sm font-medium">
          Contraseña
          <input name="password" type="password" required autoComplete="current-password"
            className="mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-3 text-base" />
        </label>
        {mensaje ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{mensaje}</p> : null}
        <button type="submit"
          className="w-full rounded-lg bg-anzu-600 px-4 py-3 text-base font-medium text-white active:bg-anzu-700">
          Entrar
        </button>
      </form>
    </main>
  );
}
