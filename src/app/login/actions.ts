"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { RUTA_INICIO, rutaSegura, type Rol } from "@/domain/acceso";

const credenciales = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

export async function iniciarSesion(formData: FormData) {
  const next = formData.get("next");
  const nextParam = typeof next === "string" && next ? `&next=${encodeURIComponent(next)}` : "";

  const parsed = credenciales.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) redirect(`/login?error=datos${nextParam}`);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  // Mensaje genérico: no revelar si el correo existe.
  if (error || !data.user) redirect(`/login?error=credenciales${nextParam}`);

  const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", data.user.id).maybeSingle();
  if (!perfil) {
    await supabase.auth.signOut();
    redirect("/login?error=sin_perfil");
  }
  const rol = perfil.rol as Rol;
  redirect(rutaSegura(typeof next === "string" ? next : null, rol) || RUTA_INICIO[rol]);
}

export async function cerrarSesion() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
