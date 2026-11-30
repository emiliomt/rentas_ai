import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 text-center">
      <h1 className="text-xl font-semibold">Página no encontrada</h1>
      <Link href="/" className="mt-4 text-anzu-600 underline">Volver al inicio</Link>
    </main>
  );
}
