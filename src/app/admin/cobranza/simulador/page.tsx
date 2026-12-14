import Link from "next/link";
import { FormularioCrud } from "@/components/crud/formulario";
import { Aviso, Encabezado } from "@/components/crud/ui";
import { un } from "@/lib/consultas";
import { createClient } from "@/lib/supabase/server";
import { obtenerProveedorPagos } from "@/services/pagos";
import type { Campo } from "@/components/crud/tipos";
import { simularDeposito } from "./actions";

export const metadata = { title: "Simulador de depósitos" };

type Fila = {
  clabe_referencia: string;
  unidades: { identificador: string; propiedades: { nombre: string } | { nombre: string }[] | null } | null;
  inquilinos: { nombre: string } | { nombre: string }[] | null;
};

export default async function SimuladorPage() {
  const supabase = await createClient();
  const mock = obtenerProveedorPagos().nombre === "mock";
  const { data } = await supabase.from("contratos")
    .select("clabe_referencia, unidades(identificador, propiedades(nombre)), inquilinos(nombre)")
    .eq("estado", "activo").not("clabe_referencia", "is", null);
  const filas = (data ?? []) as unknown as Fila[];
  const campos: Campo[] = [
    { nombre: "clabe", etiqueta: "CLABE que recibe el depósito", tipo: "select", requerido: true, opciones: [
      ...filas.map((f) => ({ valor: f.clabe_referencia, etiqueta: `${un(f.unidades?.propiedades)?.nombre ?? "—"} · ${f.unidades?.identificador ?? "—"} — ${un(f.inquilinos)?.nombre ?? "—"} (${f.clabe_referencia})` })),
      { valor: "desconocida", etiqueta: "Una CLABE que no existe (sin match)" },
    ] },
    { nombre: "monto", etiqueta: "Monto (MXN)", tipo: "text", inputMode: "decimal", requerido: true, mitad: true },
    { nombre: "metodo", etiqueta: "Método", tipo: "select", requerido: true, mitad: true, opciones: [{ valor: "spei", etiqueta: "SPEI" }, { valor: "deposito", etiqueta: "Depósito" }] },
    { nombre: "referencia", etiqueta: "Referencia del movimiento (opcional)", tipo: "text", ayuda: "Repetir una referencia prueba la idempotencia: no se duplica el pago." },
  ];
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Simulador de depósitos" volverHref="/admin/cobranza" />
      {!mock ? <Aviso>El simulador solo está disponible con el proveedor «mock».</Aviso> : (
        <>
          <Aviso tono="azul">Prueba de los rieles de cobro sin proveedor real. Usa la misma función de Postgres que el webhook (<code>/api/webhooks/pagos</code>): un SPEI exacto, uno parcial (menos que la renta), uno de más o a una CLABE inexistente. Para un comprobante de efectivo usa «Registrar comprobante» en el cargo. Después revisa <Link href="/admin/cobranza" className="underline">Cobranza</Link> y <Link href="/admin/cobranza/pendientes" className="underline">Pagos pendientes</Link>.</Aviso>
          <FormularioCrud campos={campos} guardar="Simular depósito" cancelarHref="/admin/cobranza" accion={simularDeposito} valores={{ metodo: "spei" }} />
        </>
      )}
    </div>
  );
}
