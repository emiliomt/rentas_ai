import type { Actor } from "./tipos";
import {
  ErrorNegocio, type Contrato, type ContratoDetalle, type EntradaContrato, type EstadoContrato, type RepositorioCluster,
} from "./cluster-tipos";
import {
  contratoDeDoc, docDeContratoFila, inquilinoDeDoc, propiedadDeDoc, unidadDeDoc,
  type DocContrato, type DocInquilino, type DocPropiedad, type DocUnidad,
} from "./cluster-transformar";
import { filtroDeAlcance, type ColeccionLike } from "./mongo";
import { aCentavos } from "./transformar";
import { clabeValida } from "@/lib/clabe";
import type { Ejecutor } from "./cargos-tipos";

export interface ColeccionEscritura<T> extends ColeccionLike<T> {
  insertOne(doc: T): Promise<unknown>;
  replaceOne(filtro: Record<string, unknown>, doc: T): Promise<unknown>;
  deleteOne(filtro: Record<string, unknown>): Promise<unknown>;
}

export type ColeccionesCluster = {
  propiedades: ColeccionLike<DocPropiedad>;
  unidades: ColeccionEscritura<DocUnidad>;
  inquilinos: ColeccionLike<DocInquilino>;
  contratos: ColeccionEscritura<DocContrato>;
};
/** Puertos hacia lo que todavía vive en otro almacén (cargos/pagos): el contrato no se puede borrar si tiene historial. */
export type PuertosCluster = {
  tieneDependientes: (contratoId: string) => Promise<boolean>;
  /** Bitácora (`accionesLog`): hoy solo la usa `asignarClabe` (`clabe_assigned`). */
  bitacora?: (e: { tipo: string; ejecutor: Ejecutor; unidadId: string; contratoId: string; minutos: number; payload: Record<string, unknown> }) => Promise<void>;
};

/** Índices que Mongo debe tener (equivalen a los únicos parciales de Postgres). */
export const INDICES_CONTRATOS = [
  { llave: { unidadId: 1 }, opciones: { unique: true, partialFilterExpression: { estado: "activo" }, name: "contratos_unidad_activo_uniq" } },
  { llave: { "clabe.referencia": 1 }, opciones: { unique: true, partialFilterExpression: { "clabe.referencia": { $type: "string" } }, name: "contratos_clabe_uniq" } },
  { llave: { propietarioId: 1, estado: 1, fechaFin: 1 }, opciones: { name: "contratos_alcance_idx" } },
  { llave: { inquilinoId: 1 }, opciones: { name: "contratos_inquilino_idx" } },
];

const ADMIN_MSG = "Solo un administrador puede modificar contratos.";
const exigirAdmin = (a: Actor) => { if (a.rol !== "admin") throw new ErrorNegocio("sin_permiso", ADMIN_MSG); };

function validar(d: EntradaContrato) {
  const mal = (m: string) => { throw new ErrorNegocio("datos_invalidos", m); };
  if (!(d.rentaMensual > 0)) mal("La renta mensual debe ser mayor a cero.");
  if (!(d.deposito >= 0)) mal("El depósito no puede ser negativo.");
  if (!Number.isInteger(d.diaPago) || d.diaPago < 1 || d.diaPago > 28) mal("El día de pago debe estar entre 1 y 28.");
  if (!(d.fechaFin > d.fechaInicio)) mal("La fecha de fin debe ser posterior a la de inicio.");
  if (d.garantiaPct != null && (d.garantiaPct < 0 || d.garantiaPct > 100)) mal("El porcentaje de garantía debe estar entre 0 y 100.");
  if (!d.tieneGarantia && (d.proveedorGarantia || d.polizaNumero || d.polizaVigencia)) mal("Los datos de póliza solo aplican si el contrato tiene garantía.");
}

export function repositorioClusterMongo(c: ColeccionesCluster, puertos: PuertosCluster): RepositorioCluster {
  const unidadesVisibles = (a: Actor) => c.unidades.find(filtroDeAlcance2(a)).toArray();

  /** unidad rentada ⇔ hay contrato activo (trigger trg_sync_estado_unidad). Idempotente: se puede reintentar. */
  async function sincronizarUnidad(unidadId: string) {
    const u = await c.unidades.findOne({ _id: unidadId });
    if (!u) return;
    const hayActivo = (await c.contratos.findOne({ unidadId, estado: "activo" })) !== null;
    if (hayActivo && u.estado !== "rentada") await c.unidades.replaceOne({ _id: unidadId }, { ...u, estado: "rentada" });
    else if (!hayActivo && u.estado === "rentada") await c.unidades.replaceOne({ _id: unidadId }, { ...u, estado: "vacia" });
  }

  async function exigirUnicoActivo(unidadId: string, estado: EstadoContrato, propioId?: string) {
    if (estado !== "activo") return;
    const otro = await c.contratos.findOne({ unidadId, estado: "activo" });
    if (otro && otro._id !== propioId) throw new ErrorNegocio("activo_duplicado", "Esta unidad ya tiene un contrato activo.");
  }

  async function resolverRelaciones(unidadId: string, inquilinoId: string) {
    const u = await c.unidades.findOne({ _id: unidadId });
    if (!u) throw new ErrorNegocio("datos_invalidos", "La unidad no existe.");
    if (!(await c.inquilinos.findOne({ _id: inquilinoId }))) throw new ErrorNegocio("datos_invalidos", "El inquilino no existe.");
    return u;
  }

  return {
    propiedades: {
      listar: async (a) => (await c.propiedades.find(filtroDeAlcance2(a)).toArray()).map(propiedadDeDoc).sort((x, y) => x.nombre.localeCompare(y.nombre, "es-MX")),
      obtener: async (a, id) => { const d = await c.propiedades.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] }); return d ? propiedadDeDoc(d) : null; },
    },
    unidades: {
      listar: async (a) => (await unidadesVisibles(a)).map(unidadDeDoc).sort((x, y) => x.identificador.localeCompare(y.identificador, "es-MX", { numeric: true })),
      obtener: async (a, id) => { const d = await c.unidades.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] }); return d ? unidadDeDoc(d) : null; },
    },
    inquilinos: {
      async listar(a) {
        const docs = a.rol === "admin" ? await c.inquilinos.find({}).toArray()
          : await c.inquilinos.find({ _id: { $in: (await c.contratos.find(filtroDeAlcance2(a)).toArray()).map((k) => k.inquilinoId) } }).toArray();
        return docs.map(inquilinoDeDoc).sort((x, y) => x.nombre.localeCompare(y.nombre, "es-MX"));
      },
      async obtener(a, id) {
        if (a.rol !== "admin" && !(await c.contratos.findOne({ $and: [filtroDeAlcance2(a), { inquilinoId: id }] }))) return null;
        const d = await c.inquilinos.findOne({ _id: id });
        return d ? inquilinoDeDoc(d) : null;
      },
    },
    contratos: {
      async listar(a, filtro) {
        const f = { ...filtroDeAlcance2(a), ...(filtro?.estado ? { estado: filtro.estado } : {}) };
        const docs = (await c.contratos.find(f).toArray()).sort((x, y) => x.fechaFin.localeCompare(y.fechaFin));
        const [us, is] = await Promise.all([
          c.unidades.find({ _id: { $in: docs.map((d) => d.unidadId) } }).toArray(),
          c.inquilinos.find({ _id: { $in: docs.map((d) => d.inquilinoId) } }).toArray(),
        ]);
        const ps = await c.propiedades.find({ _id: { $in: us.map((u) => u.propiedadId) } }).toArray();
        return docs.map((d): ContratoDetalle => {
          const u = us.find((x) => x._id === d.unidadId);
          return {
            ...contratoDeDoc(d), unidadIdentificador: u?.identificador ?? null,
            propiedadNombre: ps.find((p) => p._id === u?.propiedadId)?.nombre ?? null,
            inquilinoNombre: is.find((i) => i._id === d.inquilinoId)?.nombre ?? null,
          };
        });
      },
      async obtener(a, id) { const d = await c.contratos.findOne({ $and: [filtroDeAlcance2(a), { _id: id }] }); return d ? contratoDeDoc(d) : null; },

      async crear(a, datos) {
        exigirAdmin(a); validar(datos);
        const u = await resolverRelaciones(datos.unidadId, datos.inquilinoId);
        await exigirUnicoActivo(datos.unidadId, datos.estado);
        const doc = docDeContratoFila({
          id: crypto.randomUUID(), unidad_id: datos.unidadId, inquilino_id: datos.inquilinoId, renta_mensual: datos.rentaMensual, deposito: datos.deposito,
          dia_pago: datos.diaPago, fecha_inicio: datos.fechaInicio, fecha_fin: datos.fechaFin, archivo_pdf: datos.archivoPdf ?? null, estado: datos.estado,
          tiene_garantia: datos.tieneGarantia, garantia_pct: datos.garantiaPct, garantia_tope_meses: datos.garantiaTopeMeses,
          proveedor_garantia: datos.proveedorGarantia, poliza_numero: datos.polizaNumero, poliza_vigencia: datos.polizaVigencia,
          clabe_referencia: null, clabe_proveedor: null,
        }, u.propietarioId);
        await c.contratos.insertOne(doc);
        await sincronizarUnidad(datos.unidadId);
        return contratoDeDoc(doc);
      },

      async actualizar(a, id, cambios) {
        exigirAdmin(a);
        const actual = await c.contratos.findOne({ _id: id });
        if (!actual) throw new ErrorNegocio("no_encontrado", "El contrato ya no existe.");
        const previo = contratoDeDoc(actual);
        const { archivoPdf, ...resto } = cambios;
        const nuevo: Contrato = { ...previo, ...resto, ...(archivoPdf !== undefined ? { archivoPdf } : {}) };
        validar(nuevo);
        const u = await resolverRelaciones(nuevo.unidadId, nuevo.inquilinoId);
        await exigirUnicoActivo(nuevo.unidadId, nuevo.estado, id);
        const doc: DocContrato = {
          ...actual, propietarioId: u.propietarioId, unidadId: nuevo.unidadId, inquilinoId: nuevo.inquilinoId,
          rentaCentavos: aCentavos(nuevo.rentaMensual), depositoCentavos: aCentavos(nuevo.deposito), diaPago: nuevo.diaPago,
          fechaInicio: nuevo.fechaInicio, fechaFin: nuevo.fechaFin, archivoPdf: nuevo.archivoPdf, estado: nuevo.estado,
          garantia: { tiene: nuevo.tieneGarantia, pct: nuevo.garantiaPct, topeMeses: nuevo.garantiaTopeMeses, proveedor: nuevo.proveedorGarantia, polizaNumero: nuevo.polizaNumero, polizaVigencia: nuevo.polizaVigencia },
          // clabe: intacta a propósito (solo asignarClabe la cambia)
        };
        await c.contratos.replaceOne({ _id: id }, doc);
        await sincronizarUnidad(nuevo.unidadId);
        if (previo.unidadId !== nuevo.unidadId) await sincronizarUnidad(previo.unidadId);
        return contratoDeDoc(doc);
      },

      async eliminar(a, id) {
        exigirAdmin(a);
        const actual = await c.contratos.findOne({ _id: id });
        if (!actual) return;
        if (await puertos.tieneDependientes(id)) throw new ErrorNegocio("dependientes", "Este contrato ya tiene cargos o pagos y no se puede eliminar. Cámbialo a «Terminado» o «Cancelado».");
        await c.contratos.deleteOne({ _id: id });
        await sincronizarUnidad(actual.unidadId);
      },

      async asignarClabe(a, id, referencia, proveedor, opciones) {
        exigirAdmin(a);
        const actual = await c.contratos.findOne({ _id: id });
        if (!actual) throw new ErrorNegocio("no_encontrado", "El contrato no existe");
        if (actual.estado !== "borrador" && actual.estado !== "activo") throw new ErrorNegocio("datos_invalidos", "Solo los contratos en borrador o activos reciben CLABE");
        if (!clabeValida(referencia)) throw new ErrorNegocio("datos_invalidos", "La CLABE no es válida (18 dígitos con dígito verificador correcto)");
        if (actual.clabe.referencia === referencia) return; // idempotente
        if (actual.clabe.referencia) throw new ErrorNegocio("datos_invalidos", "El contrato ya tiene una CLABE asignada");
        const otro = await c.contratos.findOne({ "clabe.referencia": referencia });
        if (otro && otro._id !== id) throw new ErrorNegocio("datos_invalidos", "Esa CLABE ya está asignada a otro contrato");
        const prov = proveedor.trim() || "mock";
        await c.contratos.replaceOne({ _id: id }, { ...actual, clabe: { referencia, proveedor: prov } });
        if (opciones?.ejecutor && puertos.bitacora) {
          await puertos.bitacora({ tipo: "clabe_assigned", ejecutor: opciones.ejecutor, unidadId: actual.unidadId, contratoId: id, minutos: opciones.minutos ?? 2, payload: { clabe: referencia, proveedor: prov } });
        }
      },
    },
  };
}

/** Alcance por propietario para colecciones con `propietarioId` desnormalizado (nunca vacío para un propietario). */
export function filtroDeAlcance2(actor: Actor): Record<string, unknown> {
  const f = filtroDeAlcance(actor);
  return "_id" in f ? { propietarioId: (f._id as string | { $in: never[] }) } : f;
}
