import "server-only";
import { repositorioSupabase } from "./supabase";
import { repositorioMongo, type ColeccionLike } from "./mongo";
import type { Repositorio } from "./tipos";
import type { DocConfiguracion, DocPropietario } from "./transformar";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ProveedorDb = "supabase" | "mongo";
export const proveedorDb = (): ProveedorDb => (process.env.DB_PROVIDER === "mongo" ? "mongo" : "supabase");

let clienteMongo: Promise<import("mongodb").MongoClient> | null = null;

/**
 * Fábrica del piloto. Por defecto (sin DB_PROVIDER) todo sigue en Supabase: ninguna pantalla actual usa
 * `mongo` hasta que se decida migrar. MONGODB_URI y MONGODB_DB viven solo en el servidor.
 */
export async function obtenerRepositorio(supabase: SupabaseClient): Promise<Repositorio> {
  if (proveedorDb() === "supabase") return repositorioSupabase(supabase);
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new Error("DB_PROVIDER=mongo requiere MONGODB_URI.");
  const { MongoClient } = await import("mongodb");
  clienteMongo ??= new MongoClient(uri).connect();
  const db = (await clienteMongo).db(process.env.MONGODB_DB?.trim() || "anzu_rentas");
  return repositorioMongo({
    propietarios: db.collection<DocPropietario>("propietarios") as unknown as ColeccionLike<DocPropietario>,
    configuracion: db.collection<DocConfiguracion>("configuracion") as unknown as ColeccionLike<DocConfiguracion>,
  });
}
