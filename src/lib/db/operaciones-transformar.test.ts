import { describe, expect, it } from "vitest";
import { docDeAplicanteFila, docDeIncidenciaFila, docDeMensajeFila } from "./operaciones-transformar";
import { aplicanteDeDoc } from "./colocacion-mongo";
import { incidenciaDeDoc } from "./incidencias-mongo";
import { mensajeDeDoc } from "./mensajes-mongo";
import { docDeInquilinoFila } from "./cluster-transformar";

describe("exportación: filas de Postgres → documentos de Mongo", () => {
  it("incidencia: desnormaliza el propietario y conserva fotos y fechas", () => {
    const d = docDeIncidenciaFila({ id: "i", unidad_id: "u", descripcion: "Fuga", prioridad: "alta", estado: "resuelta", fotos: null, fecha: "2026-04-01", resuelta_en: "2026-04-03", created_at: "t", updated_at: "t" }, "o1");
    expect(incidenciaDeDoc(d)).toEqual({ id: "i", unidadId: "u", propietarioId: "o1", descripcion: "Fuga", prioridad: "alta", estado: "resuelta", fotos: [], fecha: "2026-04-01", resueltaEn: "2026-04-03" });
  });
  it("mensaje: conserva estado, aprobación y llave de idempotencia", () => {
    const m = mensajeDeDoc(docDeMensajeFila({
      id: "m", canal: "whatsapp", destinatario: "528112345678", destinatario_nombre: null, plantilla: "cobro", variables: { a: 1 }, cuerpo: "Hola", estado: "enviado", creado_por: "agent", creado_por_id: "agent:n8n",
      aprobado_por: "u", aprobado_at: "t1", enviado_at: "t2", contract_id: "k", cargo_id: "c", dedupe_key: "dk", proveedor: "manual", proveedor_msg_id: null, error: null, intentos: 1, envio_iniciado_at: null, motivo_descarte: null, created_at: "t0",
    }));
    expect(m).toMatchObject({ id: "m", estado: "enviado", aprobadoPor: "u", dedupeKey: "dk", contratoId: "k", cargoId: "c", intentos: 1 });
  });
  it("aplicante: dinero en centavos y documentos con subidoEn; el inquilino conserva su perfil de evaluación", () => {
    const d = docDeAplicanteFila({
      id: "a", unidad_id: "u", etapa: "aprobado", nombre: "Ana", telefono: null, email: null, renta_propuesta: "9500.50", ingreso_mensual_declarado: 30000, ingreso_verificado: true, empleador: "X",
      antiguedad_meses: 12, buro_resultado: "sin_atrasos", referencias: [{ nombre: "L", telefono: "1" }], documentos: [{ tipo: "otro", path: "aplicantes/a/x.pdf", nombre: "x", subido_at: "t" }], notas: null,
      decidido_por: "u", decidido_at: "t", decision_motivo: null, evaluacion_al_decidir: { reglas: [{ clave: "ingreso", cumple: true }], cumple_todo: true }, inquilino_id: null, contrato_id: null, created_at: "t", updated_at: "t",
    });
    expect(d.rentaPropuestaCentavos).toBe(950050);
    const a = aplicanteDeDoc(d);
    expect(a).toMatchObject({ rentaPropuesta: 9500.5, ingresoMensualDeclarado: 30000, documentos: [{ tipo: "otro", subidoAt: "t" }], evaluacionAlDecidir: { cumpleTodo: true } });
    expect(docDeInquilinoFila({ id: "i", nombre: "A", telefono: null, email: null, aval_texto: null, aval_archivo: null, ingreso_mensual_declarado: "30000.00", ingreso_verificado: true, empleador: "X", antiguedad_meses: 12, buro_resultado: "sin_atrasos", referencias: [] }).perfil)
      .toMatchObject({ ingresoMensualCentavos: 3000000, ingresoVerificado: true });
    expect(docDeInquilinoFila({ id: "i", nombre: "A", telefono: null, email: null, aval_texto: null, aval_archivo: null }).perfil).toBeUndefined();
  });
});
