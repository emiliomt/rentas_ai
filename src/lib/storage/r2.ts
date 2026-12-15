import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { acotarSegundos, claveValida, type Almacen } from "./tipos";

export type ConfigR2 = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string };

/** Cloudflare R2 por su API S3. Bucket PRIVADO: solo se lee con URLs firmadas de vida corta. */
export function almacenR2(cfg: ConfigR2, cliente?: S3Client): Almacen {
  const s3 = cliente ?? new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  const exigir = (k: string) => { if (!claveValida(k)) throw new Error("Clave de archivo inválida."); };
  return {
    async subir(k, bytes, contentType) {
      exigir(k);
      await s3.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: k, Body: bytes, ContentType: contentType }));
    },
    async borrar(k) {
      exigir(k);
      await s3.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: k }));
    },
    async urlFirmada(k, s) {
      exigir(k);
      return getSignedUrl(s3, new GetObjectCommand({ Bucket: cfg.bucket, Key: k }), { expiresIn: acotarSegundos(s) });
    },
  };
}

/** Lee R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET. null si falta alguna. */
export function configR2DeEntorno(env: Record<string, string | undefined> = process.env): ConfigR2 | null {
  const [accountId, accessKeyId, secretAccessKey, bucket] = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"].map((k) => env[k]?.trim());
  return accountId && accessKeyId && secretAccessKey && bucket ? { accountId, accessKeyId, secretAccessKey, bucket } : null;
}
