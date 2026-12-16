# Guion de prueba de punta a punta (con cron en AWS Lambda)

Objetivo: comprobar con datos **ficticios** que todo lo construido en las fases 1 a 6 funciona contra tu Supabase y tu Railway reales, antes de usarlo con clientes.

> **Datos de prueba en producción.** Este guion crea datos en tu base real. Nómbralos siempre con el prefijo **`ZZ PRUEBA`** para reconocerlos y bórralos al final (sección 12). El `action_log` es de solo agregar: las acciones de prueba quedan registradas, y es lo esperado.
> **Nada sale a nadie.** `MESSAGING_PROVIDER=dry-run` y `PAYMENT_PROVIDER=mock` significan que no se envía ningún WhatsApp ni se mueve dinero. Aun así usa teléfonos y correos ficticios.
> **Nunca** pegues llaves ni secretos en el chat, el repo o capturas.

Marca cada casilla al terminar. Si algo falla, anota el texto exacto del error y la pantalla.

---

## 0. Antes de empezar
- [ ] `https://rentasai-production.up.railway.app/api/health` responde `200`, `"ok": true`, `problemas: []`, `advertencias: []`.
- [ ] En Supabase → *Authentication → Providers → Email*, **Allow new users to sign up** está **apagado**.
- [ ] Plan **Pro** activo en el proyecto; en *Database → Backups* hay respaldos diarios.
- [ ] Tienes a mano, en tu gestor de contraseñas: `CRON_SECRET`, `PAYMENT_WEBHOOK_SECRET`.

## 1. Cron en AWS Lambda
**Crear la función** (consola de AWS → Lambda → *Create function*, Node.js 22, región `us-west-1`).

Código (acepta `{"tarea":"diario","periodo":"2026-12"}` en el evento de prueba; sin evento hace el diario):

```js
const TAREAS = new Set(["diario", "generar-cargos", "actualizar-vencidos"]);

export const handler = async (evento = {}) => {
  const tarea = evento.tarea ?? "diario";
  const periodo = evento.periodo;
  if (!TAREAS.has(tarea)) throw new Error(`Tarea desconocida: ${tarea}`);
  if (periodo !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) throw new Error("periodo debe ser YYYY-MM");

  const base = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  const secreto = (process.env.CRON_SECRET ?? "").trim();
  if (!/^https?:\/\//.test(base) || !secreto) throw new Error("Faltan APP_URL o CRON_SECRET");

  const url = `${base}/api/cron/${tarea}${periodo ? `?periodo=${periodo}` : ""}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${secreto}` },
    signal: AbortSignal.timeout(55_000),
  });
  const cuerpo = await r.text();
  console.log(JSON.stringify({ tarea, estado: r.status, cuerpo: cuerpo.slice(0, 1000) }));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return { tarea, estado: r.status };
};
```

- [ ] *Configuration → Environment variables:* `APP_URL=https://rentasai-production.up.railway.app` y `CRON_SECRET` (mismo valor que en Railway). Escríbelas en la consola de AWS.
- [ ] *Configuration → General configuration → Timeout:* **60 segundos**.
- [ ] **Prueba negativa:** *Test* con evento `{"tarea":"diario"}` **antes** de poner bien el secreto (o con uno equivocado) debe fallar con `HTTP 401`. Corrige y sigue.
- [ ] **Prueba positiva:** *Test* con `{"tarea":"diario"}` → verde, `estado: 200`. En *Monitor → CloudWatch logs* se ve un JSON con `"ok": true` y los bloques `generacion`, `vencidos`, `liquidaciones`.
- [ ] **Programación:** EventBridge → *Scheduler → Create schedule*, recurrente `cron(30 0 * * ? *)`, zona horaria **America/Monterrey**, destino la función, reintentos 2. (Hazlo al final, después de las pruebas.)
- [ ] Si falla: `401` → el secreto no coincide; `503` → falta `CRON_SECRET` en el servicio web de Railway; `500` → mira *Deploy Logs* en Railway.

## 2. Catálogos ficticios (como administrador)
Entra a `/admin` con tu usuario administrador.
- [ ] **Propietario:** `ZZ PRUEBA Propietario`, comisión **porcentaje 10 %**, correo ficticio.
- [ ] **Propiedad** `ZZ PRUEBA Edificio` y **unidad** `ZZ-1` (estado vacía).
- [ ] **Inquilino** `ZZ PRUEBA Inquilino`, teléfono `8100000000`.
- [ ] **Contrato** de la unidad: renta **$8,500**, día de pago **5**, vigencia desde el 1.º del mes pasado por 12 meses. Actívalo.
- [ ] La unidad pasa sola a **rentada**.
- [ ] Se puede asignar **CLABE** al contrato (si hay proveedor mock) y queda en la bitácora.
- [ ] Sube el **PDF** del contrato (cualquier PDF pequeño) y ábrelo con su enlace; debe abrir y el enlace expira a los 5 minutos.

## 3. Acceso del propietario y privacidad (RLS)
- [ ] En *Propietarios*, crea el **acceso al portal** del propietario de prueba. Copia la contraseña temporal (se muestra una sola vez).
- [ ] En una **ventana privada**, entra a `/portal` con ese usuario.
- [ ] Ve solo **su** unidad: el inquilino aparece solo con **nombre** (sin teléfono, correo, aval ni contrato).
- [ ] Intenta abrir `/admin` estando como propietario: te rechaza.
- [ ] Si tienes otro propietario real, confirma que **no** ve datos ajenos (no uses datos reales: crea un segundo `ZZ PRUEBA Propietario B` y compara).

## 4. Cobranza con el cron
- [ ] Lambda, *Test* con `{"tarea":"generar-cargos","periodo":"AAAA-MM"}` (mes actual). Respuesta 200 y aparece el **cargo de $8,500** en *Cobranza*.
- [ ] Repite la misma prueba: **no duplica** el cargo (idempotente).
- [ ] *Test* `{"tarea":"actualizar-vencidos"}`. Un cargo cuyo día de pago + gracia ya pasó queda **vencido**.
- [ ] Registra un **pago parcial** de $3,000 con comprobante (foto o PDF). El cargo queda **parcial/vencido** con saldo $5,500.
- [ ] Intenta pagar **$6,000** (más que el saldo): lo rechaza.
- [ ] Registra los **$5,500** restantes: el cargo queda **pagado**.
- [ ] El propietario (ventana privada) ve el pago en su portal; **no** ve el comprobante de pago.

## 5. Webhook de pagos (depósitos)
Crea primero otro cargo pendiente (otro mes) para tener contra qué conciliar.
- [ ] **Firma incorrecta →** `401`. **Sin `PAYMENT_WEBHOOK_SECRET` →** `503` (ya lo tienes puesto, así que verás el 401).
- [ ] **Depósito válido:** desde la Terminal de tu Mac, con el secreto en una variable (no lo escribas en el historial; usa `read -s`):

```bash
read -s WH_SECRET; export WH_SECRET
CUERPO='{"referencia":"ZZ-PRUEBA-001","clabe":"<CLABE_DEL_CONTRATO>","monto":8500,"fecha":"AAAA-MM-DD","metodo":"spei","ordenante":"ZZ PRUEBA"}'
FIRMA=$(printf '%s' "$CUERPO" | openssl dgst -sha256 -hmac "$WH_SECRET" -hex | sed 's/^.* //')
curl -s -w '\nHTTP %{http_code}\n' -X POST https://rentasai-production.up.railway.app/api/webhooks/pagos \
  -H "content-type: application/json" -H "x-anzu-signature: sha256=$FIRMA" -d "$CUERPO"
unset WH_SECRET
```
- [ ] Respuesta 200 y el cargo más antiguo queda **conciliado**.
- [ ] **Repite exactamente la misma llamada:** no crea otro pago (idempotente por `referencia`).
- [ ] **Sin match:** cambia la `clabe` por una inexistente y la `referencia`: responde 200 y queda un **pendiente de conciliación**, sin inventar pago.
- [ ] **Excedente:** manda un monto mayor al saldo con otra `referencia`: aplica lo que cabe y el resto queda pendiente.
- [ ] **Comprobante por verificar:** en un cargo, «Registrar comprobante para verificar». El cargo **no cambia** hasta pulsar **Confirmar pago** en *Cobranza → Pagos pendientes*. Prueba también **Rechazar** (pide motivo).

## 6. Gastos y aprobación por enlace
- [ ] **Gasto chico** (p. ej. $800, «se cobra al propietario»): se registra sin aprobación.
- [ ] **Gasto mayor al umbral** ($2,000 por defecto) por ejemplo $3,500: queda **pendiente de aprobación del propietario** y **no** entra a la liquidación.
- [ ] Genera el **enlace de aprobación** y ábrelo en ventana privada **sin iniciar sesión**: `/aprobar/<token>`. Un simple GET **no** decide; hay que pulsar Aprobar/Rechazar.
- [ ] Aprueba. El gasto pasa a aprobado. Reabrir el mismo enlace: ya no sirve (un solo uso).
- [ ] Repite con otro gasto y **Rechaza**: queda como no cobrable.

## 7. Liquidación
- [ ] En *Liquidaciones*, **Calcular** el mes del propietario de prueba. Comisión = 10 % de lo **cobrado**; los gastos aprobados restan; el pendiente de aprobación no aparece.
- [ ] **Recalcular** no duplica; si cambias el modelo de comisión del propietario, la pantalla avisa.
- [ ] Descarga el **PDF** del estado de cuenta.
- [ ] Prueba del **cron de liquidación:** cambia temporalmente *Configuración → día de liquidación* al día de hoy y en Lambda *Test* `{"tarea":"diario"}`: el bloque `liquidaciones` del log debe mostrar `generadas ≥ 1` (del mes anterior). **Devuelve el día a 20 después.**
- [ ] **Marcar pagada** exige fecha, monto igual al neto y referencia. Con monto distinto lo rechaza.
- [ ] Tras marcarla, el cargo y los gastos de ese periodo quedan **congelados** (no se pueden editar).
- [ ] El propietario ve la liquidación **solo cuando está pagada**, con su PDF.
- [ ] El mensaje «Te depositamos…» incluye el enlace firmado; ábrelo sin iniciar sesión: abre el PDF. Un enlace alterado (cambia una letra) no abre.

## 8. Mensajes (bandeja, modo prueba)
- [ ] En *Mensajes*, «Sugeridos de hoy»: crea un **borrador** de recordatorio.
- [ ] **Aprobar:** queda «enviado (simulado)» y la pantalla avisa que **no salió ningún WhatsApp**.
- [ ] Prueba «Abrir en WhatsApp» y «Copiar» con el teléfono ficticio (no lo envíes).
- [ ] Un borrador **descartado** no se puede aprobar; uno fallido se puede reintentar.
- [ ] Desde la liquidación pagada, **«Enviar a la bandeja»** crea un borrador para aprobar.

## 9. Incidencias
- [ ] Crea una incidencia con 2 fotos y prioridad alta. El propietario la ve con fotos.
- [ ] Pásala a **resuelta**: se guarda la fecha de resolución; al reabrirla se limpia.

## 10. Colocación de inquilinos
- [ ] Crea una unidad `ZZ-2` vacía → **Iniciar colocación** (pasa a «en colocación»).
- [ ] Alta de un aplicante `ZZ PRUEBA Aplicante`: ingreso $20,000, buró sin atrasos, 2 referencias, antigüedad 12 meses, renta propuesta $8,000.
- [ ] El **checklist** muestra cumple/no cumple por regla (3× renta, buró, referencias, antigüedad).
- [ ] No existen campos de edad, estado civil, hijos ni nacionalidad.
- [ ] **Aprobar** sin cumplir todo exige justificación; **Rechazar** exige motivo. Queda en bitácora quién decidió.
- [ ] Convertir a contrato crea **inquilino + contrato en borrador**. Actívalo: la unidad pasa a rentada. Marca **entregado**.

## 11. Rol `agent` y n8n (solo si los vas a usar ya)
- [ ] En el SQL Editor define la contraseña **fuera del repo**: `alter role agent password '<larga y aleatoria>';` (no la pegues en el chat).
- [ ] Conecta n8n por el pooler con el usuario `agent.<ref-del-proyecto>`.
- [ ] Verifica que `agent` **solo** ejecuta: `create_incident`, `generate_settlement`, `list_overdue_charges`, `normalizar_telefono_wa`, `queue_message`. Cualquier otra función debe dar `permission denied`.
- [ ] `agent` no puede leer tablas ni **aprobar** mensajes.
- [ ] **Nunca** uses la llave `service_role` en n8n.

## 12. Limpieza
- [ ] Borra con las pantallas de la app los datos `ZZ PRUEBA` (contratos, inquilinos, unidades, propiedades, propietarios). Algunos no se pueden borrar si tienen pagos o liquidaciones; en ese caso déjalos con el prefijo o archívalos.
- [ ] Revoca el acceso del propietario de prueba.
- [ ] Restaura *día de liquidación* a **20** y cualquier otro ajuste de Configuración que hayas cambiado.
- [ ] Activa la **programación de EventBridge** del cron (sección 1) si no lo hiciste.
- [ ] Al día siguiente, en CloudWatch, confirma que corrió a las 00:30 de Monterrey con `estado: 200`.

## Resultado
Si todo lo anterior pasa, el sistema está listo para operar con datos reales. Si algo falla, anota: pantalla, qué hiciste, texto exacto del error y la hora, y revisa *Deploy Logs* en Railway y CloudWatch en AWS.
