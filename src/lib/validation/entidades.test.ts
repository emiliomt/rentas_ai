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
  const base = { nombre: " Ana ", email: " ANA@Correo.MX ", telefono: "", rfc: "", clabe: "", tipo_comision: "porcentaje", comision_valor: "5", comision_tope: "", comision_colocacion: "" };
  it("normaliza, convierte vacíos a null y la colocación a 0", () => {
    const r = propietarioSchema.parse(base);
    expect(r).toEqual({ nombre: "Ana", email: "ana@correo.mx", telefono: null, rfc: null, clabe: null, tipo_comision: "porcentaje", comision_valor: 5, comision_tope: null, comision_colocacion: 0 });
  });
  it("RFC en mayúsculas y CLABE con espacios", () => {
    const r = propietarioSchema.parse({ ...base, rfc: "xaxx010101000", clabe: "0321 8000 0118 3597 19" });
    expect(r.rfc).toBe("XAXX010101000");
    expect(r.clabe).toBe("032180000118359719");
  });
  it("rechaza CLABE con verificador malo, porcentaje fuera de rango y correo inválido", () => {
    const r = propietarioSchema.safeParse({ ...base, clabe: "032180000118359718", comision_valor: "101", email: "x" });
    expect(r.success).toBe(false);
    const campos = r.error!.issues.map((i) => i.path[0]);
    expect(campos).toEqual(expect.arrayContaining(["clabe", "comision_valor", "email"]));
  });
  it("acepta valor con 2 decimales, no con 3", () => {
    expect(propietarioSchema.safeParse({ ...base, comision_valor: "4.5" }).success).toBe(true);
    expect(propietarioSchema.safeParse({ ...base, comision_valor: "4.555" }).success).toBe(false);
  });
  it("con tope exige el tope; los otros tipos lo descartan", () => {
    expect(propietarioSchema.safeParse({ ...base, tipo_comision: "porcentaje_con_tope" }).success).toBe(false);
    const ok = propietarioSchema.parse({ ...base, tipo_comision: "porcentaje_con_tope", comision_tope: "800" });
    expect(ok.comision_tope).toBe(800);
    expect(propietarioSchema.parse({ ...base, comision_tope: "800" }).comision_tope).toBeNull();
  });
  it("cuota fija admite montos mayores a 100; el porcentaje no", () => {
    expect(propietarioSchema.parse({ ...base, tipo_comision: "fija", comision_valor: "2500", comision_colocacion: "3000" })).toMatchObject({ tipo_comision: "fija", comision_valor: 2500, comision_colocacion: 3000 });
    expect(propietarioSchema.safeParse({ ...base, comision_valor: "2500" }).success).toBe(false);
    expect(propietarioSchema.safeParse({ ...base, tipo_comision: "rara" }).success).toBe(false);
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
    expect(inquilinoSchema.parse({ nombre: "Luis", telefono: "", email: "", aval_texto: "" })).toEqual({
      nombre: "Luis", telefono: null, email: null, aval_texto: null, ingreso_mensual_declarado: null, ingreso_verificado: false,
      empleador: null, antiguedad_meses: null, buro_resultado: null, referencias: [],
    });
    expect(inquilinoSchema.safeParse({ nombre: "Luis", telefono: "abc" }).success).toBe(false);
  });
});

describe("inquilino: datos de evaluación", () => {
  const base = { nombre: "Luis", ingreso_mensual_declarado: "28,000.50", ingreso_verificado: "on", empleador: " Manufacturas SA ", antiguedad_meses: "36", buro_resultado: "sin_atrasos" };
  it("convierte ingreso, antigüedad y buró; arma el arreglo de referencias solo con las capturadas", () => {
    const r = inquilinoSchema.parse({ ...base, ref1_nombre: "Pedro", ref1_telefono: "81 1111 2222", ref1_relacion: "Familiar" });
    expect(r).toMatchObject({ ingreso_mensual_declarado: 28000.5, ingreso_verificado: true, empleador: "Manufacturas SA", antiguedad_meses: 36, buro_resultado: "sin_atrasos" });
    expect(r.referencias).toEqual([{ nombre: "Pedro", telefono: "81 1111 2222", relacion: "Familiar" }]);
    expect("ref1_nombre" in r).toBe(false);
  });
  it("dos referencias, en orden", () => {
    const r = inquilinoSchema.parse({ ...base, ref1_nombre: "A", ref1_telefono: "8100000001", ref2_nombre: "B", ref2_telefono: "8100000002" });
    expect(r.referencias.map((x) => x.nombre)).toEqual(["A", "B"]);
  });
  it("ingreso verificado exige ingreso; una referencia incompleta se rechaza", () => {
    expect(inquilinoSchema.safeParse({ nombre: "Luis", ingreso_verificado: "on" }).success).toBe(false);
    const r = inquilinoSchema.safeParse({ nombre: "Luis", ref1_nombre: "Pedro" });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0])).toContain("ref1_telefono");
  });
  it("rechaza ingreso negativo, antigüedad absurda y buró inventado", () => {
    expect(inquilinoSchema.safeParse({ nombre: "L", ingreso_mensual_declarado: "-1" }).success).toBe(false);
    expect(inquilinoSchema.safeParse({ nombre: "L", antiguedad_meses: "1201" }).success).toBe(false);
    expect(inquilinoSchema.safeParse({ nombre: "L", buro_resultado: "excelente" }).success).toBe(false);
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
    expect(r.tiene_garantia).toBe(false);
    expect(r.garantia_pct).toBeNull();
    expect(r.garantia_tope_meses).toBeNull();
  });
  it("garantía encendida exige % y tope", () => {
    const r = contratoCrearSchema.safeParse({ ...base, tiene_garantia: "on" });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(["garantia_pct", "garantia_tope_meses"]));
    const ok = contratoCrearSchema.parse({ ...base, tiene_garantia: "on", garantia_pct: "100", garantia_tope_meses: "3" });
    expect(ok.garantia_pct).toBe(100);
    expect(ok.garantia_tope_meses).toBe(3);
  });
  it("datos de póliza: se guardan con garantía y se descartan sin ella", () => {
    const con = contratoCrearSchema.parse({ ...base, tiene_garantia: "on", garantia_pct: "100", garantia_tope_meses: "3", proveedor_garantia: " Proveedor ", poliza_numero: "POL-1", poliza_vigencia: "2027-05-01" });
    expect(con).toMatchObject({ proveedor_garantia: "Proveedor", poliza_numero: "POL-1", poliza_vigencia: "2027-05-01" });
    const sin = contratoCrearSchema.parse({ ...base, proveedor_garantia: "X", poliza_numero: "Y", poliza_vigencia: "2027-05-01" });
    expect(sin).toMatchObject({ tiene_garantia: false, proveedor_garantia: null, poliza_numero: null, poliza_vigencia: null });
    expect(contratoCrearSchema.safeParse({ ...base, tiene_garantia: "on", garantia_pct: "100", garantia_tope_meses: "3", poliza_vigencia: "31/12/2027" }).success).toBe(false);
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
    fd.set("nombre", ""); fd.set("email", "x"); fd.set("comision_valor", "5");
    const r = propietarioSchema.safeParse(planoDeForm(fd));
    expect(r.success).toBe(false);
    const e = estadoDesdeZod(r.error!, fd);
    expect(e.errores?.nombre).toBe("Ingresa el nombre");
    expect(e.errores?.email).toBe("Correo inválido");
    expect(e.valores?.comision_valor).toBe("5");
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
  it("los mensajes de nuestras funciones (P0001) se muestran tal cual", () => {
    expect(mensajeDeDb({ code: "P0001", message: "La fecha del pago no puede ser futura" }, "guardar")).toBe("La fecha del pago no puede ser futura");
    expect(mensajeDeDb({ code: "P0001", message: "Ya se pagó más que eso: el monto no puede ser menor a $500.00" }, "guardar")).toContain("$500.00");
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
