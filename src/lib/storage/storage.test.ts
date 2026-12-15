import { describe, expect, it } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { almacenMemoria } from "./memoria";
import { almacenR2, configR2DeEntorno } from "./r2";
import { acotarSegundos, claveValida } from "./tipos";

describe("claveValida", () => {
  it("rechaza escapes y rutas absolutas", () => {
    for (const k of ["", "/x", "a/../b", "../x", "a//b", "a\\b", "./a"]) expect(claveValida(k)).toBe(false);
    expect(claveValida("inquilinos/aplicantes/123/ine.jpg")).toBe(true);
  });
});
describe("acotarSegundos", () => {
  it("limita la vida de la URL", () => {
    expect(acotarSegundos()).toBe(300);
    expect(acotarSegundos(99999)).toBe(900);
    expect(acotarSegundos(-5)).toBe(1);
    expect(acotarSegundos(Number.NaN)).toBe(300);
  });
});
describe("almacén en memoria", () => {
  it("sube, firma y borra", async () => {
    const a = almacenMemoria();
    await a.subir("x/y.pdf", new Uint8Array([1]), "application/pdf");
    expect(a.objetos.size).toBe(1);
    expect(await a.urlFirmada("x/y.pdf", 60)).toContain("expira=60");
    await a.borrar("x/y.pdf");
    expect(a.objetos.size).toBe(0);
    await expect(a.subir("../x", new Uint8Array(), "a/b")).rejects.toThrow();
  });
});
describe("R2", () => {
  const cfg = { accountId: "acc", accessKeyId: "AKIA_PRUEBA", secretAccessKey: "secreto-de-prueba", bucket: "docs" };
  it("firma una URL de lectura sin red, con expiración acotada", async () => {
    const url = new URL(await almacenR2(cfg).urlFirmada("inquilinos/a/b.pdf", 99999));
    expect(url.host).toBe("docs.acc.r2.cloudflarestorage.com");
    expect(url.pathname).toBe("/inquilinos/a/b.pdf");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
    expect(url.href).not.toContain("secreto-de-prueba");
  });
  it("envía los comandos esperados", async () => {
    const enviados: { n: string; i: Record<string, unknown> }[] = [];
    const falso = { send: async (c: { constructor: { name: string }; input: Record<string, unknown> }) => { enviados.push({ n: c.constructor.name, i: c.input }); return {}; } } as unknown as S3Client;
    const a = almacenR2(cfg, falso);
    await a.subir("a/b.png", new Uint8Array([1]), "image/png");
    await a.borrar("a/b.png");
    expect(enviados.map((e) => e.n)).toEqual(["PutObjectCommand", "DeleteObjectCommand"]);
    expect(enviados[0]!.i).toMatchObject({ Bucket: "docs", Key: "a/b.png", ContentType: "image/png" });
  });
  it("configR2DeEntorno exige las cuatro variables", () => {
    expect(configR2DeEntorno({ R2_ACCOUNT_ID: "a" })).toBeNull();
    expect(configR2DeEntorno({ R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c", R2_BUCKET: "d" })).toMatchObject({ bucket: "d" });
  });
});
