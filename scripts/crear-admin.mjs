#!/usr/bin/env node
// Crea (o repara) un usuario ADMIN de Anzu Rentas: usuario de Supabase Auth + fila en `profiles`.
// En producción el seed NO se ejecuta, así que este es el primer paso para poder entrar.
//
//   node --env-file=.env.local scripts/crear-admin.mjs correo@dominio.com "Nombre Apellido" [contraseña]
//
// Requiere NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (la service role NUNCA se imprime ni se guarda).
// Sin contraseña, genera una aleatoria y la muestra UNA sola vez. Es idempotente: si el usuario ya existe, solo asegura su perfil admin.
import { randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const [correoArg, nombreArg, passwordArg] = process.argv.slice(2);
const fallar = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const service = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !service) fallar("Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY (cárgalas con --env-file=.env.local).");
if (!/^https?:\/\//.test(url)) fallar("NEXT_PUBLIC_SUPABASE_URL debe empezar con https://");

const correo = (correoArg ?? "").trim().toLowerCase();
const nombre = (nombreArg ?? "").trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || !nombre) {
  fallar('Uso: node --env-file=.env.local scripts/crear-admin.mjs correo@dominio.com "Nombre Apellido" [contraseña]');
}
if (passwordArg !== undefined && (passwordArg.length < 10 || passwordArg.length > 72)) fallar("La contraseña debe tener entre 10 y 72 caracteres.");

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const generada = passwordArg === undefined;
const password = passwordArg ?? Array.from({ length: 16 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");

const supabase = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

// ¿La base ya tiene el esquema? (si no, el perfil no se podrá crear)
const prueba = await supabase.from("profiles").select("id", { head: true, count: "exact" });
if (prueba.error) fallar(`No se pudo leer la tabla profiles: ${prueba.error.message}. ¿Aplicaste las migraciones (supabase db push)?`);

// 1) Usuario de Auth (si ya existe, se reutiliza)
let userId;
let existia = false;
const creado = await supabase.auth.admin.createUser({ email: correo, password, email_confirm: true });
if (creado.error) {
  if (!/already|registered|exists/i.test(creado.error.message ?? "")) fallar(`No se pudo crear el usuario: ${creado.error.message}`);
  existia = true;
  for (let pagina = 1; !userId && pagina <= 20; pagina++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page: pagina, perPage: 200 });
    if (error) fallar(`No se pudo buscar al usuario existente: ${error.message}`);
    userId = data.users.find((u) => u.email?.toLowerCase() === correo)?.id;
    if (data.users.length < 200) break;
  }
  if (!userId) fallar("El correo ya está registrado pero no se pudo localizar al usuario.");
  if (!generada) {
    const { error } = await supabase.auth.admin.updateUserById(userId, { password });
    if (error) fallar(`No se pudo actualizar la contraseña: ${error.message}`);
  }
} else {
  userId = creado.data.user.id;
}

// 2) Perfil admin. No se convierte en admin a un propietario por accidente.
const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", userId).maybeSingle();
if (perfil?.rol === "propietario") fallar("Ese correo ya es de un PROPIETARIO. Usa otro correo para el administrador.");
const { error: errPerfil } = await supabase.from("profiles").upsert({ id: userId, rol: "admin", propietario_id: null, nombre });
if (errPerfil) {
  if (!existia) await supabase.auth.admin.deleteUser(userId); // no dejar un usuario sin perfil
  fallar(`No se pudo crear el perfil admin: ${errPerfil.message}`);
}

console.log(`✔ Administrador listo: ${correo} (${nombre})`);
if (existia) console.log(generada ? "  El usuario ya existía: se conservó su contraseña y se aseguró su perfil admin." : "  El usuario ya existía: se actualizó su contraseña y se aseguró su perfil admin.");
else if (generada) console.log(`  Contraseña temporal (se muestra una sola vez): ${password}\n  Cámbiala al entrar en «Mi cuenta».`);
console.log(`  Inicia sesión en ${process.env.APP_URL ?? "https://<tu-app>.up.railway.app"}/login`);
