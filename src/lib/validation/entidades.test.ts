import { describe, expect, it } from "vitest";
import { passwordSchema } from "./password";
import { clabeValida } from "@/lib/clabe";
import { detectarTipo, nombreSeguro } from "@/lib/archivos-puro";
import { esErrorDeEsquema, estadoDesdeZod, mensajeDeDb, planoDeForm } from "@/lib/crud";
import {
  contratoCrearSchema, contratoEditarSchema, inquilinoSchema, propiedadSchema, propietarioSchema, unidadSchema,
} from "./entidades";

const U = "a1000000-0000-4000-8000-000000000001";

describe("CLABE", () => {
  it("valida dígito verificador (ejemplos publicados)", () => {
    expect(clabeValida("032180000118359719")).toBe(true);
    expect(clabeValida("002010077777777771")).toBe(true);
    expect(clabeValida("032180000118359718")).toBe(false);
    expect(clabeValida("123")).toBe(false);
  });
});

describe("propietarioSchema", () => {
  const base = { nombre: " Ana ", email: " ANA@Correo.MX ", telefono: "", rfc: "", clabe: "", comision_pct: "5" };
  it("normaliza y convierte vacíos a null", () => {
    const r = propietarioSchema.parse(base);
    expect(r).toEqual({ nombre: "Ana", email: "ana@correo.mx", telefono: null, rfc: null, clabe: null, comision_pct: 5 });
  });
  it("RFC en mayúsculas y CLABE con espacios", () => {
    const r = propietarioSchema.parse({ ...base, rfc: "xaxx010101000", clabe: "0321 8000 0118 3597 19" });
    expect(r.rfc).toBe("XAXX010101000");
    expect(r.clabe).toBe("032180000118359719");
  });
  it("rechaza CLABE con verificador malo, comisión fuera de rango y correo inválido", () => {
    const r = propietarioSchema.safeParse({ ...base, clabe: "032180000118359718", comision_pct: "101", email: "x" });
    expect(r.success).toBe(false);
    const campos = r.error!.issues.map((i) => i.path[0]);
    expect(campos).toEqual(expect.arrayContaining(["clabe", "comision_pct", "email"]));
  });
  it("acepta comisión con 2 decimales, no con 3", () => {
    expect(propietarioSchema.safeParse({ ...base, comision_pct: "4.5" }).success).toBe(true);
    expect(propietarioSchema.safeParse({ ...base, comision_pct: "4.555" }).success).toBe(false);
  });
});

describe("otras entidades", () => {
  it("propiedad exige propietario válido", () => {
    expect(propiedadSchema.safeParse({ nombre: "A", direccion: "B", ciudad: "C", propietario_id: "x" }).success).toBe(false);
    expect(propiedadSchema.safeParse({ nombre: "A", direccion: "B", ciudad: "C", propietario_id: U }).success).toBe(true);
  });
  it("unidad no acepta 'rentada' manual", () => {
    const base = { propiedad_id: U, identificador: "Depto 1" };
    expect(unidadSchema.safeParse({ ...base, estado: "rentada" }).success).toBe(false);
    expect(unidadSchema.safeParse({ ...base, estado: "mantenimiento" }).success).toBe(true);
    expect(unidadSchema.safeParse(base).success).toBe(true);
  });
  it("inquilino: correo y teléfono opcionales", () => {
    expect(inquilinoSchema.parse({ nombre: "Luis", telefono: "", email: "", aval_texto: "" }))
      .toEqual({ nombre: "Luis", telefono: null, email: null, aval_texto: null });
    expect(inquilinoSchema.safeParse({ nombre: "Luis", telefono: "abc" }).success).toBe(false);
  });
});

describe("contrato", () => {
  const base = {
    unidad_id: U, inquilino_id: U, renta_mensual: "12,500.50", deposito: "12500", dia_pago: "5",
    fecha_inicio: "2026-01-01", fecha_fin: "2026-12-31", estado: "activo",
  };
  it("convierte montos con formato y garantía apagada → null", () => {
    const r = contratoCrearSchema.parse({ ...base, garantia_pct: "50", garantia_tope_meses: "3" });
    expect(r.renta_mensual).toBe(12500.5);
    expect(r.deposito).toBe(12500);
    expect(r.dia_pago).toBe(5);
    expect(r.garantia_pago).toBe(false);
    expect(r.garantia_pct).toBeNull();
    expect(r.garantia_tope_meses).toBeNull();
  });
  it("garantía encendida exige % y tope", () => {
    const r = contratoCrearSchema.safeParse({ ...base, garantia_pago: "on" });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(["garantia_pct", "garantia_tope_meses"]));
    const ok = contratoCrearSchema.parse({ ...base, garantia_pago: "on", garantia_pct: "100", garantia_tope_meses: "3" });
    expect(ok.garantia_pct).toBe(100);
    expect(ok.garantia_tope_meses).toBe(3);
  });
  it("fechas, día de pago y renta", () => {
    expect(contratoCrearSchema.safeParse({ ...base, fecha_fin: "2026-01-01" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, fecha_fin: "2026-02-30" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, dia_pago: "29" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, dia_pago: "0" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, renta_mensual: "0" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, renta_mensual: "" }).success).toBe(false);
    expect(contratoCrearSchema.safeParse({ ...base, deposito: "-1" }).success).toBe(false);
  });
  it("editar no acepta cambiar la unidad", () => {
    const r = contratoEditarSchema.parse({ ...base, unidad_id: "otra" });
    expect("unidad_id" in r).toBe(false);
  });
});

describe("crud helpers", () => {
  it("estadoDesdeZod devuelve un error por campo y conserva valores", () => {
    const fd = new FormData();
    fd.set("nombre", ""); fd.set("email", "x"); fd.set("comision_pct", "5");
    const r = propietarioSchema.safeParse(planoDeForm(fd));
    expect(r.success).toBe(false);
    const e = estadoDesdeZod(r.error!, fd);
    expect(e.errores?.nombre).toBe("Ingresa el nombre");
    expect(e.errores?.email).toBe("Correo inválido");
    expect(e.valores?.comision_pct).toBe("5");
  });
  it("un error de esquema (migración faltante) dice qué hacer, no «error inesperado»", () => {
    for (const code of ["PGRST204", "PGRST205", "PGRST202", "42703", "42P01", "42883"]) {
      const m = mensajeDeDb({ code, message: "Could not find the 'datos_pago' column of 'configuracion' in the schema cache" }, "guardar");
      expect(m, code).toContain("migración");
      expect(m, code).toContain("/api/health");
      expect(esErrorDeEsquema({ code })).toBe(true);
    }
    expect(esErrorDeEsquema({ code: "23505" })).toBe(false);
    expect(esErrorDeEsquema({})).toBe(false);
    expect(mensajeDeDb({ code: "XX000", message: "x" }, "guardar")).toContain("error inesperado");
  });
  it("traduce errores de Postgres", () => {
    expect(mensajeDeDb({ code: "23505", message: 'duplicate key value violates unique constraint "contratos_unidad_activo_uniq"' }, "guardar"))
      .toContain("contrato activo");
    expect(mensajeDeDb({ code: "23503", message: "x" }, "eliminar")).toContain("No se puede eliminar");
    expect(mensajeDeDb({ code: "23503", message: "x" }, "guardar")).toContain("ya no existe");
    expect(mensajeDeDb({ code: "XX000", message: "secreto interno" }, "guardar")).not.toContain("secreto");
  });
});

describe("passwordSchema", () => {
  it("exige 10+ caracteres y que coincidan", () => {
    expect(passwordSchema.safeParse({ password: "corta", confirmar: "corta" }).success).toBe(false);
    const r = passwordSchema.safeParse({ password: "una-clave-larga", confirmar: "otra-clave-larga" });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.path[0]).toBe("confirmar");
    expect(passwordSchema.safeParse({ password: "una-clave-larga", confirmar: "una-clave-larga" }).success).toBe(true);
  });
});

describe("archivos", () => {
  const bytes = (...n: number[]) => new Uint8Array([...n, ...new Array(16).fill(0)]);
  it("detecta tipo por firma, no por nombre", () => {
    expect(detectarTipo(new TextEncoder().encode("%PDF-1.7\n"))).toBe("pdf");
    expect(detectarTipo(bytes(0xff, 0xd8, 0xff))).toBe("jpeg");
    expect(detectarTipo(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(detectarTipo(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(detectarTipo(new TextEncoder().encode("\0\0\0\x18ftypheic\0\0\0\0"))).toBe("heic");
    expect(detectarTipo(new TextEncoder().encode("<script>alert(1)</script>"))).toBeNull();
    expect(detectarTipo(new Uint8Array())).toBeNull();
  });
  it("nombre seguro", () => {
    expect(nombreSeguro("Contrato Colotlán (final).pdf")).toBe("Contrato_Colotlan_final");
    expect(nombreSeguro("../../etc/passwd")).toBe("passwd");
    expect(nombreSeguro("   .pdf")).toBe("archivo");
  });
});
