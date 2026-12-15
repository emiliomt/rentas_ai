import { FormularioCrud } from "@/components/crud/formulario";
import type { Campo } from "@/components/crud/tipos";
import { Encabezado } from "@/components/crud/ui";
import { esErrorDeEsquema, MENSAJE_ESQUEMA, valoresDeFila } from "@/lib/crud";
import { createClient } from "@/lib/supabase/server";
import { guardarConfiguracion } from "./actions";

export const metadata = { title: "Configuración" };

const CAMPOS: Campo[] = [
  { nombre: "dias_gracia", etiqueta: "Días de gracia", tipo: "number", paso: "1", min: "0", max: "60", inputMode: "numeric", requerido: true, mitad: true,
    ayuda: "Un cargo pasa a «vencido» cuando han pasado su día de pago + estos días sin cubrirse." },
  { nombre: "dias_aviso_previo", etiqueta: "Aviso previo (días antes)", tipo: "number", paso: "1", min: "0", max: "30", inputMode: "numeric", requerido: true, mitad: true,
    ayuda: "Recordatorio de WhatsApp N días antes del vencimiento. 0 = sin aviso previo." },
  { nombre: "comision_default_pct", etiqueta: "Comisión por defecto (%)", tipo: "number", paso: "0.01", min: "0", max: "100", inputMode: "decimal", requerido: true,
    ayuda: "Se propone al dar de alta un propietario nuevo. No cambia la de los propietarios existentes." },
  { nombre: "umbral_aprobacion_gasto", etiqueta: "Aprobación de gastos mayores a (MXN)", tipo: "number", paso: "0.01", min: "0", inputMode: "decimal", requerido: true, mitad: true,
    ayuda: "Un gasto que se cobra al propietario y supera este monto espera su aprobación (enlace de un solo uso) antes de entrar a la liquidación." },
  { nombre: "dia_liquidacion", etiqueta: "Día de liquidación", tipo: "number", paso: "1", min: "1", max: "28", inputMode: "numeric", requerido: true, mitad: true,
    ayuda: "Ese día el cron diario deja listos los borradores del mes anterior; tú los revisas y marcas el pago." },
  { nombre: "datos_pago", etiqueta: "Datos de pago para los recordatorios", tipo: "textarea",
    ayuda: "Solo de respaldo: si el contrato tiene su CLABE propia, el recordatorio usa esa. Máx. 500 caracteres." },
  { nombre: "colocacion_ingreso_multiplo", etiqueta: "Colocación · ingreso mínimo (× renta)", tipo: "number", paso: "0.5", min: "0", max: "20", inputMode: "decimal", requerido: true, mitad: true,
    ayuda: "El ingreso mensual del aplicante debe ser al menos N veces la renta. 0 = no se exige." },
  { nombre: "colocacion_min_referencias", etiqueta: "Colocación · referencias mínimas", tipo: "number", paso: "1", min: "0", max: "10", inputMode: "numeric", requerido: true, mitad: true,
    ayuda: "Referencias completas (nombre y teléfono). 0 = no se exige." },
  { nombre: "colocacion_antiguedad_min_meses", etiqueta: "Colocación · antigüedad laboral mínima (meses)", tipo: "number", paso: "1", min: "0", max: "600", inputMode: "numeric", requerido: true, mitad: true,
    ayuda: "0 = no se exige." },
  { nombre: "colocacion_buro_sin_graves", etiqueta: "Colocación · exigir buró sin atrasos graves", tipo: "checkbox",
    ayuda: "Las reglas son una guía: la decisión final siempre la toma una persona." },
];

const CLAVES = ["dias_gracia", "dias_aviso_previo", "comision_default_pct", "umbral_aprobacion_gasto", "dia_liquidacion", "datos_pago",
  "colocacion_ingreso_multiplo", "colocacion_buro_sin_graves", "colocacion_min_referencias", "colocacion_antiguedad_min_meses"];

export default async function ConfiguracionPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("configuracion").select(CLAVES.join(", ")).eq("id", 1).maybeSingle();
  return (
    <div className="max-w-2xl">
      <Encabezado titulo="Configuración" />
      {error || !data ? <p role="alert" className="text-sm text-red-700">{error && esErrorDeEsquema(error) ? MENSAJE_ESQUEMA : "No se pudo cargar la configuración. ¿Se aplicaron las migraciones?"}</p> : (
        <FormularioCrud campos={CAMPOS} valores={valoresDeFila(data as unknown as Record<string, unknown>, CLAVES)} accion={guardarConfiguracion} cancelarHref="/admin" />
      )}
    </div>
  );
}
