# Anzu Rentas

Administración de propiedades en renta (México). **El cliente es el propietario**: Anzu le cobra la renta al inquilino,
administra la unidad y le paga al propietario cada mes. La comisión es un % de la renta cobrada (por propietario; por defecto 5 %).
Interfaz en español (es-MX), montos en MXN, zona horaria `America/Monterrey`, móvil primero. Sin pagos en línea.

**Roles:** `admin` (operador de Anzu: ve y edita todo) · `propietario` (solo ve lo suyo, en modo lectura).

> **Estado:** MVP completo (pasos 1–7). Todo se probó con pruebas unitarias, pruebas SQL contra Postgres 16 y pruebas de humo con un
> Supabase simulado. Lo que **no** se ha probado es el flujo completo contra un proyecto real de Supabase + Railway: ver [Pendiente de validar](#pendiente-de-validar).

## Índice
1. [Stack y estructura](#stack-y-estructura)
2. [Setup local](#setup-local)
3. [Variables de entorno](#variables-de-entorno)
4. [Base de datos y migraciones](#base-de-datos-y-migraciones)
5. [Deploy en Railway](#deploy-en-railway)
6. [Automatizaciones (crons)](#automatizaciones-crons)
7. [Qué hace cada pantalla](#qué-hace-cada-pantalla)
8. [Reglas de negocio](#reglas-de-negocio)
9. [Seguridad y privacidad](#seguridad-y-privacidad)
10. [Pruebas](#pruebas)
11. [Preparado para después](#preparado-para-después)
12. [Pendiente de validar](#pendiente-de-validar)

## Stack y estructura
Next.js 15 (App Router) · TypeScript estricto · Tailwind 4 · Supabase (Postgres, Auth, Storage) · zod · Vitest · `@react-pdf/renderer` · deploy en Railway.

```
src/
  app/admin/…      pantallas de admin (dashboard, cobranza, gastos, incidencias, liquidaciones, recordatorios, catálogos, configuración)
  app/portal/…     portal del propietario (solo lectura)
  app/api/         cron/* (protegidos con CRON_SECRET), liquidaciones/[id]/pdf, health
  domain/          lógica de negocio PURA y probada: cobranza, liquidación, cargos mensuales, recordatorios, acceso por rol
  lib/             supabase, validaciones zod, dinero/fechas es-MX, archivos, PDF, configuración de despliegue
  services/        ingesta-comprobantes.ts (interfaz preparada, sin conectar)
supabase/
  migrations/      esquema, RLS, storage, reglas (fuente de verdad)
  aplicar-en-sql-editor.sql   las migraciones en un solo archivo (generado)
  seed.sql         DATOS FICTICIOS para desarrollo local
  tests/           pruebas SQL de RLS/triggers + runner sin Docker
scripts/           crear-admin, generar-sql, cron-llamar, smoke/ (pruebas de humo)
```

## Setup local
Requisitos: Node ≥ 20 y, para la base local, el [Supabase CLI](https://supabase.com/docs/guides/cli) con Docker.

```bash
npm install
supabase start                  # levanta Postgres/Auth/Storage locales
supabase db reset               # aplica migraciones + seed ficticio
cp .env.example .env.local      # llena las llaves con la salida de `supabase status`
npm run dev                     # http://localhost:3000
```

Usuarios del seed (contraseña `demo-anzu-2026`; **solo local**): `admin@demo.anzu.test`, `maria.garza@demo.anzu.test` (propietaria, 5 %), `jorge.salinas@demo.anzu.test` (propietario, 4.5 %), `laura.cantu@demo.anzu.test` (propietaria). 3 propietarios y 8 unidades; `Casa B` (Saltillo) queda vacía para la colocación de la Fase 5.
Todos los datos del seed llevan el prefijo `[FICTICIO]`; las fechas son relativas a hoy (3 meses de cargos, un moroso, un pago parcial vencido, un contrato por vencer y liquidaciones de hace 2 meses).

Sin Docker puedes probar la base con un Postgres desechable (simula roles/auth/storage de Supabase): `npm run test:db`.

## Variables de entorno
| Variable | Valor | Cuándo es necesaria |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` (con `https://`) | **siempre** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publishable key (`sb_publishable_…`) o `anon` | **siempre** |
| `SUPABASE_SERVICE_ROLE_KEY` | secret key (`sb_secret_…`) o `service_role`. **Secreta**, solo servidor | crear accesos de propietarios, crons, `crear-admin`, diagnóstico completo en `/api/health` |
| `CRON_SECRET` | cadena aleatoria de ≥ 16 caracteres | crons (sin ella quedan deshabilitados, HTTP 503) |
| `PAYMENT_PROVIDER` | `mock` (por defecto; es el único implementado) | opcional |
| `PAYMENT_WEBHOOK_SECRET` | cadena aleatoria de ≥ 16 caracteres. **Secreta** | recibir depósitos en `/api/webhooks/pagos` (sin ella el webhook responde 503) |
| `LINK_SIGNING_SECRET` | cadena aleatoria de ≥ 16 caracteres. **Secreta**, solo servidor | firmar el enlace al estado de cuenta (PDF) que va en el mensaje de depósito; sin ella no se genera el enlace |
| `MESSAGING_PROVIDER` | `dry-run` (por defecto) o `whatsapp_cloud` (esqueleto sin implementar: deja los envíos en «fallido») | opcional; canal de envío de la bandeja de mensajes |
| `APP_URL` | URL pública de la app | solo en el servicio de Railway Cron (`cron-llamar.mjs`) |

Si falta o es inválida alguna obligatoria, **todas** las páginas muestran «Falta configurar la aplicación» (HTTP 503) con lo que falta, y el motivo queda en los logs.
Las llaves nuevas (`sb_…`) y las clásicas (JWT) funcionan por igual.

## Base de datos y migraciones
```
20260101000001_schema.sql               tablas, enums, triggers (estado de cargos, congelamiento de liquidaciones)
20260101000002_rls.sql                  helpers de rol, políticas RLS, vista portal_contratos, privilegios
20260101000003_storage.sql              buckets privados + políticas de Storage
20260101000004_sync_estado_unidad.sql   la unidad pasa a rentada/vacía según su contrato activo
20260101000005_cobranza_reglas.sql      un pago no excede el saldo del cargo; incidencias.resuelta_en automática
20260101000006_liquidaciones.sql        vistas de movimientos liquidables + marcar_liquidacion_pagada() atómica
20260101000007_storage_propietario.sql  el propietario solo lee comprobantes de GASTOS y fotos de incidencias
20260101000008_service_role.sql         privilegios explícitos de service_role
20260101000009_datos_pago.sql           datos de pago para los recordatorios (configuración)
20260101000010_action_log_y_agent.sql   action_log (append-only), action_minutes, log_action(), rol de BD `agent`
20260101000011_metodo_pago_spei.sql     método de pago `transferencia` → `spei`; nuevo valor `otro`
20260101000012_campos_inquilino_y_cargo.sql  datos de evaluación del inquilino; cargos.recordatorios_enviados
20260101000013_operaciones_rpc.sql      funciones (RPC) que hacen TODA la escritura de dinero/estados; se revoca el DML directo
20260101000014_rieles_de_cobro.sql      CLABE por contrato, webhook de pagos (conciliación en SQL), comprobantes por verificar, pagos pendientes
20260101000015_liquidacion_y_aprobaciones.sql  generate_settlement() en SQL, pago con monto/referencia, aprobación de gastos por enlace de un solo uso
20260101000016_cola_de_mensajes.sql     outbound_messages (borrador→aprobado→enviado), queue_message(), list_overdue_charges(), aprobación solo de personas
20260101000017_colocacion_de_inquilinos.sql  unidad 'en_colocacion', applicants, checklist de evaluación con reglas configurables, decisión humana, conversión a inquilino + contrato
20260101000018_modelo_comercial_y_garantia.sql  modelo de comisión por propietario (porcentaje / con tope / fija) que usa generate_settlement; datos de garantía y póliza por contrato
20260101000019_clabe_valida_en_check.sql      corrige «No tienes permiso» al crear/editar contratos (EXECUTE sobre clabe_valida, usada en un CHECK)
20260101000020_calcular_digito_clabe_en_check.sql  completa la 19: clabe_valida() llama a calcular_digito_clabe()
20260101000021_aprobacion_gasto_desde_portal.sql  el propietario aprueba/rechaza gastos grandes desde el portal (misma regla que el enlace; no se puede decidir dos veces)
```

**Regla de oro:** pagos, cargos, gastos, incidencias, liquidaciones y recordatorios **solo se modifican con funciones** (`register_payment`, `generate_charges`, `register_expense`, `create_incident`, …). Nadie (ni `authenticated` ni `service_role`) puede hacer `insert/update/delete` directo. La app y n8n las llaman igual (RPC), y cada llamada deja una fila en `action_log` (quién, qué, minutos, payload). Si necesitas corregir datos a mano en el SQL Editor, usa esas funciones.

**Rol `agent` (para n8n).** La migración 10 crea el rol `agent` **sin contraseña** y sin acceso a tablas; solo puede ejecutar funciones de una lista explícita (hoy: `create_incident`). Defínele la contraseña **fuera del repo**, en el SQL Editor: `alter role agent password '<larga y aleatoria>';` y conecta n8n directo a Postgres (pooler: usuario `agent.<ref-del-proyecto>`). **No uses la llave `service_role` en n8n.**

**Cómo aplicarlas**
- **Local (CLI):** `supabase db reset` (incluye el seed).
- **Proyecto en la nube, con CLI:** `supabase link --project-ref <ref>` y `supabase db push`.
- **Proyecto en la nube, sin CLI:** pega **todo** [`supabase/aplicar-en-sql-editor.sql`](supabase/aplicar-en-sql-editor.sql) en *Supabase → SQL Editor* y ejecútalo **una sola vez** en un proyecto vacío. Cada migración va en su propia transacción: si una falla, vuelve a ejecutar desde esa migración (las anteriores ya quedaron aplicadas). Se regenera con `npm run db:bundle` (una prueba falla si se desactualiza).
- **Nunca ejecutes `seed.sql` en producción**: crea usuarios con contraseña conocida.

**Actualizar la base de datos cuando salgan migraciones nuevas.** El archivo `aplicar-en-sql-editor.sql` es solo para un proyecto **vacío**; si ya lo aplicaste y después se agrega una migración, **no lo vuelvas a pegar** (falla con «already exists» y no cambia nada). Aplica únicamente el archivo nuevo:
- *SQL Editor:* abre `supabase/migrations/<la-nueva>.sql`, pega su contenido y ejecútalo.
- *CLI:* `supabase db push` aplica solo las que faltan.
Cómo saber cuáles te faltan: abre `/api/health` (con `SUPABASE_SERVICE_ROLE_KEY`): dice «Falta aplicar la migración …». Si una pantalla muestra «A la base de datos le falta aplicar una migración reciente», es lo mismo.
Si tras aplicar una migración la app sigue sin verla, ejecuta `notify pgrst, 'reload schema';` en el SQL Editor.

**Storage** (buckets privados; el primer segmento de la ruta decide quién puede leer):
`comprobantes/{unidad_id}/pagos|gastos/…` · `contratos/{unidad_id}/…` · `incidencias/{unidad_id}/…` · `inquilinos/{inquilino_id}/…` (solo admin).
Tamaño máximo 10 MB; se valida la **firma real** del archivo (no la extensión) y se sirven con enlaces firmados de 5 minutos.

## Deploy en Railway
Orden recomendado (la app compila aunque falte configuración, pero **no abre** hasta completarla):

**1. Supabase (nube)**
1. Crea un proyecto en [supabase.com](https://supabase.com). En *Project Settings → API Keys* copia la **Project URL**, la **publishable key** y la **secret key** (las clásicas `anon` / `service_role` están en *Legacy API keys*).
2. En *Authentication → Providers → Email* desactiva el registro público (*Allow new users to sign up*): los usuarios los crea el admin.
3. Aplica las migraciones (ver arriba; lo más simple: pegar `aplicar-en-sql-editor.sql` en el SQL Editor).

**2. Railway — servicio web.** Variables (antes del primer deploy; si las agregas después, vuelve a desplegar): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`.
Railway detecta Next.js solo: compila con `npm run build` y arranca con `npm run start` (usa el `PORT` asignado).

**3. Crear el primer administrador** (sin esto nadie puede entrar; crear el usuario en *Authentication* **no** crea su perfil):
- **Sin terminal:** *Authentication → Users → Add user → Create new user* (correo, contraseña y **Auto Confirm User**). Luego, en *SQL Editor*:
  ```sql
  insert into public.profiles (id, rol, nombre)
  select id, 'admin', 'Tu Nombre' from auth.users where lower(email) = lower('tucorreo@dominio.com');
  ```
  Debe decir `1 row affected`.
- **Con terminal** (variables en `.env.local`): `npm run crear-admin -- tucorreo@dominio.com "Tu Nombre"`. Idempotente; no convierte a un propietario en admin.

**4. Verifica** abriendo `https://<tu-app>.up.railway.app/api/health`:

| Respuesta | Significa |
|---|---|
| `200` `{"ok":true,…}` | Todo listo: variables, Supabase, migraciones y al menos un admin |
| `503` + `Falta NEXT_PUBLIC_…` | Variable ausente en Railway → agrégala y redespliega |
| `503` + `Inválida NEXT_PUBLIC_SUPABASE_URL` | Falta `https://` o está mal escrita |
| `503` + `No se pudo conectar a Supabase` | URL de otro proyecto o proyecto pausado (los gratuitos se pausan por inactividad) |
| `503` + `Las migraciones no están aplicadas` | Falta aplicar el SQL |
| `503` + `Falta aplicar la migración …` | Tu base no tiene una migración reciente: aplica ese archivo (ver «Actualizar la base de datos») |
| `503` + `No existe ningún administrador` | Falta tu fila en `profiles` (paso 3) |
| `esquema: null` | No hay `SUPABASE_SERVICE_ROLE_KEY`: no se pudo verificar |

`/api/health` es público pero solo devuelve booleanos, nunca valores de variables. Una vez estable puedes ponerlo como *Healthcheck Path* en Railway.

**5. Automatizaciones:** configura el servicio de cron (siguiente sección).

**Diagnóstico de inicio de sesión**
- *«Tu usuario aún no tiene acceso»*: el correo y la contraseña son correctos, pero ese usuario no tiene fila en `public.profiles`. En *SQL Editor*:
  ```sql
  select u.email, p.rol from auth.users u left join public.profiles p on p.id = u.id order by u.created_at desc;
  ```
  `rol` vacío → ejecuta el `insert` del paso 3 con tu correo exacto. Error `relation "public.profiles" does not exist` → faltan las migraciones.
- *«No pudimos verificar tu acceso por un problema del sistema»*: la app no pudo *leer* `profiles` (permisos o esquema); el motivo exacto queda en los *Deploy Logs* (`[login] no se pudo leer profiles: …`).
- *«Internal Server Error» (500)*: revisa *Deploy Logs* y `/api/health`.

## Automatizaciones (crons)
Tres endpoints `POST` protegidos con `Authorization: Bearer $CRON_SECRET` (comparación en tiempo constante; sin secreto configurado → 503; incorrecto → 401; otros métodos → 405). Todos son **idempotentes**: se pueden repetir sin duplicar nada.

| Endpoint | Qué hace |
|---|---|
| `/api/cron/diario` | **El que se programa.** Genera los cargos del mes el **día 1** (y, si ese día no corrió, cualquier otro día en que el mes siga sin cargos) y marca como **vencidos** los cargos no pagados que pasaron su día de pago + días de gracia |
| `/api/cron/generar-cargos[?periodo=YYYY-MM]` | Solo genera cargos (por defecto, el mes actual). Útil para recuperar un mes |
| `/api/cron/actualizar-vencidos` | Solo recalcula estados |

`?periodo=` acepta el mes actual o anteriores; uno futuro o mal formado da 400. Cada ejecución escribe una línea JSON en los logs (`evento: cron-diario…`) y responde con un resumen.

**Programarlo en Railway** (un servicio aparte, de la misma repo):
1. En el proyecto: *New → GitHub Repo →* esta misma repo (será el servicio «cron»).
2. *Variables:* `APP_URL` = URL pública del servicio web (con `https://`) y `CRON_SECRET` = **el mismo valor** que en el servicio web.
3. *Settings → Deploy → Custom Start Command:* `npm run cron:diario`
4. *Settings → Cron Schedule:* `30 6 * * *` — Railway usa **UTC**; Monterrey es UTC−6 todo el año (sin horario de verano desde 2022), así que es la 00:30 local.
5. Prueba una vez desde tu computadora: `APP_URL=https://<tu-app> CRON_SECRET=<secreto> npm run cron:diario`. Debe imprimir `✔ diario → HTTP 200` y un resumen.

También se puede disparar a mano desde la app: botón **«Generar cargos»** en *Cobranza* (misma función que el cron, con la sesión del admin).

**Reglas de la generación de cargos** (función de Postgres `generate_charges`, probada en `supabase/tests/funciones.sql`): solo contratos `activo`; el cargo vence el *día de pago* del mes; **se genera si ese vencimiento cae dentro de la vigencia** del contrato (inicio ≤ vence ≤ fin). Sin prorrateo: la renta es siempre mensual completa; un contrato que inicia después del día de pago no genera cargo ese mes (la primera renta suele cobrarse a la firma). Un cargo puntual se ajusta o elimina desde su detalle en *Cobranza*.

**Recordatorios de cobranza** (`/admin/recordatorios`): lista diaria con el texto de WhatsApp ya armado. **El sistema NO envía mensajes**; la persona copia el texto o lo abre en WhatsApp (`wa.me`, con el número normalizado a 52 + 10 dígitos) y lo manda. Tipos:
- **Aviso previo:** vence en exactamente N días (N configurable; 0 = sin aviso).
- **Vence hoy.**
- **Atrasados:** saldo pendiente tras el vencimiento, sin insistir a diario: al día 1, 3 y 7 de atraso y luego cada 7 días.
Los textos son cordiales (sin amenazas ni recargos), usan el **saldo** (no el monto total si hubo pago parcial) e incluyen la **CLABE del contrato** (si no tiene, los datos de pago de Configuración). «Marcar enviado» deja constancia con la hora (y se puede deshacer).

## Rieles de cobro (Fase 2)
- **CLABE por contrato:** cada contrato (borrador o activo) recibe una CLABE única (18 dígitos con dígito verificador) al crearse; se ve en su ficha y si falta hay botón «Generar CLABE». Solo cambia con `assign_clabe()`. Hoy la genera `MockPaymentProvider` (banco ficticio 999); un proveedor real implementa `PaymentProvider` (`src/services/pagos/proveedor.ts`: asignar CLABE, recibir webhook, consultar movimiento) y se activa con `PAYMENT_PROVIDER`.
- **Webhook** `POST /api/webhooks/pagos`: JSON `{ "referencia": "…", "clabe": "…", "monto": 8500, "fecha": "AAAA-MM-DD", "metodo": "spei", "ordenante": "…" }` con la cabecera `x-anzu-signature: sha256=<HMAC-SHA256 del cuerpo con PAYMENT_WEBHOOK_SECRET>`. Firma incorrecta → 401; datos inválidos → 400; sin secreto → 503. La conciliación la hace Postgres (`receive_payment_webhook`): **idempotente por `referencia`**; aplica el depósito a los cargos abiertos del contrato (el más antiguo primero) → `conciliado` o `parcial` (el cargo queda `parcial`/`vencido`, según su fecha); si no hay contrato activo con esa CLABE (**sin match**) o sobra dinero (**excedente**) no se inventa ningún pago: queda un **pendiente de conciliación**. Responde 200 en esos casos (reintentar no sirve).
- **Comprobantes por verificar:** en el detalle de un cargo, «Registrar comprobante para verificar» (efectivo, foto de transferencia). Queda **por verificar** y el cargo no cambia. En *Cobranza → Pagos pendientes* una persona pulsa **Confirmar pago** (se crea el pago) o **Rechazar** (con motivo). Quién decidió queda en `action_log` (`approved_by`); el sistema y los agentes no pueden confirmar ni rechazar.
- **Pagos por conciliar:** se aplican a un cargo o se descartan con motivo, también con registro en `action_log`.
- **Simulador (mock):** *Cobranza → Simular depósito* prueba un SPEI exacto, uno parcial, uno de más, uno a una CLABE inexistente y la idempotencia, por el mismo camino que el webhook. Con `curl`:
  ```bash
  CUERPO='{"referencia":"PRUEBA-1","clabe":"<CLABE del contrato>","monto":8500}'
  FIRMA="sha256=$(printf '%s' "$CUERPO" | openssl dgst -sha256 -hmac "$PAYMENT_WEBHOOK_SECRET" -hex | sed 's/^.* //')"
  curl -X POST "$APP_URL/api/webhooks/pagos" -H "x-anzu-signature: $FIRMA" -d "$CUERPO"
  ```

**Configuración** (`/admin/configuracion`): días de gracia (0–60), aviso previo (0–30), comisión por defecto y datos de pago. Al cambiar los días de gracia se recalculan los estados de inmediato.

## Liquidación del día 20 y aprobación de gastos (Fase 3)
- **`generate_settlement(propietario, periodo)`** (Postgres, `SECURITY DEFINER`): calcula y guarda el borrador (idempotente: el mismo periodo se recalcula, no se duplica). Lo usan la app, el cron diario y n8n (el rol `agent` puede ejecutarlo; devuelve JSON con totales y cuántos gastos quedaron **pendientes de aprobación**). Reemplaza al temporal `save_settlement_draft`. Errores curados: periodo ≠ día 1 o futuro, propietario inexistente, ya pagada, «Cierra primero la liquidación pendiente de AAAA-MM», sin movimientos.
- **Día de liquidación** (`configuracion.dia_liquidacion`, 20 por defecto): el cron diario deja listos los **borradores del mes anterior** de todos los propietarios (no paga ni envía nada). El administrador los revisa y marca el pago.
- **Marcar pagada** registra **fecha, monto transferido y referencia** (clave de rastreo/folio). El monto debe coincidir con el neto (un neto ≤ 0 no se dispersa: se arrastra) y la referencia es obligatoria si hay depósito. Las liquidaciones pagadas antes de la Fase 3 muestran «—».
- **Mensaje al propietario**: en una liquidación pagada, la pantalla arma *«Te depositamos $X de [periodo]. Tu estado de cuenta: [enlace]»* para **copiar** (no se envía; en la Fase 4 se encolará en `outbound_messages`). El enlace es un token firmado (HMAC con `LINK_SIGNING_SECRET`, vence a los 30 días, solo liquidaciones pagadas) en `/api/estado-cuenta/<token>`; abre el PDF sin iniciar sesión.
- **Aprobación de gastos** (`configuracion.umbral_aprobacion_gasto`, MXN 2,000 por defecto): un gasto que se cobra al propietario y **supera** el umbral queda en `pendiente_aprobacion_propietario` y **no entra a la liquidación** hasta que se apruebe (cambiar el monto de uno aprobado lo vuelve a pendiente). El administrador genera un enlace (`request_expense_approval`, vale 7 días; uno vigente por gasto) y copia el mensaje. El propietario abre `/aprobar/<token>` **sin iniciar sesión** y aprueba o rechaza (solo con un POST, un GET no decide). El token es aleatorio (244 bits), **se guarda solo su hash**, se usa **una vez**, vence y nunca aparece en `action_log`. Rechazar deja el gasto como no cobrable. La decisión (`expense_approved` / `expense_rejected`, actor `owner:<id>`) queda en `action_log`. Solo la app en el servidor (service role) consulta/decide enlaces: `agent` y las sesiones de usuario no.
- *Incidencias* no tienen monto en el modelo actual, por eso la aprobación se aplica a **Gastos**.

## Bandeja de mensajes (Fase 4)
- **`outbound_messages`**: destinatario (formato wa.me), canal `whatsapp`, plantilla, variables, cuerpo, estado `borrador → aprobado → enviado | fallido` (más `descartado`), `creado_por` (agent/human), `aprobado_por`, `enviado_at`, `contract_id`/`cargo_id`. Solo se escribe con funciones; el propietario no ve nada (RLS) y `anon`/`agent` no leen la tabla.
- **Los agentes crean borradores, las personas aprueban.** `approve_messages`, `discard_message`, `retry_message` y `mark_message_sent_manually` rechazan (42501) a `agent`, a `service_role` y a claims de JWT falsos: solo una sesión de administrador. La aprobación y el envío quedan en `action_log`.
- **Pantalla «Mensajes»** (antes «Recordatorios»): borradores por aprobar (individual o en lote, con casillas), aprobados sin enviar y fallidos (reintentar), «Sugeridos de hoy» (los recordatorios de cobranza de siempre, con «Crear borrador») y enviados de hoy. Se conservan **Abrir en WhatsApp**, **Copiar** y **Ya lo envié / Marcar enviado** para mandar a mano.
- **`MessagingProvider`** (`src/services/mensajeria/`): `DryRunMessagingProvider` (por defecto; solo deja una línea en el log, sin texto ni teléfono completo) y `WhatsAppCloudProvider` (esqueleto sin implementar). **En modo prueba aprobar marca «enviado (simulado)» pero NO sale ningún WhatsApp**, y la pantalla lo avisa; un envío simulado no cuenta como recordatorio enviado. El envío lo hace el servidor: `begin_message_send` reserva el mensaje (sin doble envío; una reserva caída se retoma a los 10 min), el proveedor manda y `mark_message_sent`/`mark_message_failed` cierran el intento (solo `service_role`).
- **Para n8n** (rol `agent`, solo EXECUTE): `list_overdue_charges()` (cargos vencidos con saldo, teléfono normalizado, CLABE, atraso), `queue_message(destinatario, plantilla, cuerpo, variables, contract_id, cargo_id, dedupe_key, nombre, actor_id)` (crea el borrador; un `dedupe_key` repetido devuelve el existente, p. ej. `recordatorio:<cargo>:<tipo>:<fecha>`) y `create_incident(...)` (Fase 1).
- Los mensajes de la Fase 3 (depósito de liquidación y aprobación de gasto) tienen **«Enviar a la bandeja»**: quedan como borrador para que los apruebes.

## Colocación de inquilinos (Fase 5)
- **Estado `en_colocacion`** de la unidad (se suma a rentada / vacía / mantenimiento). Una unidad en colocación no vuelve sola a «vacía»; al activarse un contrato pasa a «rentada», y al terminar el contrato vuelve a «vacía». «Iniciar colocación» (solo desde «vacía») y el alta del primer aplicante la ponen en colocación.
- **`applicants`** (RLS: solo administradores; el propietario no ve nada): ligados a una unidad, con `etapa` `prospecto → documentos → evaluacion → aprobado | rechazado → contrato → entregado`, contacto, renta propuesta, datos de evaluación (ingreso, verificado, empleador, antigüedad, buró, referencias) y documentos. Solo se escribe con funciones (`create_applicant`, `update_applicant`, `set_applicant_stage`, `add/remove_applicant_document`, `decide_applicant`, `convert_applicant_to_contract`, `mark_applicant_delivered`, `set_unit_placement`); todas son de **personas administradoras**: `agent` y `service_role` reciben 42501.
- **Checklist de evaluación** (`evaluate_applicant`, calculado en SQL): ingreso ≥ N× la renta propuesta, buró sin atrasos graves, mínimo de referencias completas (nombre + teléfono) y antigüedad laboral mínima. Muestra **cumple / no cumple** por regla (con el detalle y lo que falta capturar). Los umbrales viven en **Configuración** (`colocacion_*`; 0 = la regla no se exige).
- **La decisión la toma una persona** (`decide_applicant`, solo desde «evaluación»): aprobar o rechazar queda en `action_log` con quién decidió y el checklist de ese momento (que además se guarda en el aplicante). Rechazar exige motivo; aprobar sin cumplir todas las reglas exige una justificación. Las reglas son una guía, nunca deciden solas.
- **No se usan ni se guardan** edad, estado civil, hijos, nacionalidad ni ningún dato personal protegido: ni la tabla ni el formulario tienen esos campos, `update_applicant` rechaza cualquier campo fuera de su lista y la prueba `colocacion.sql` lo vigila.
- **Al pasar a «contrato»** (`convert_applicant_to_contract`, solo un aplicante aprobado) se crean el **inquilino** (con los datos del aplicante) y el **contrato en borrador** con los términos que captures; el contrato se activa desde Contratos (entonces la unidad pasa a «rentada») y después se registra la **entrega** (`entregado`).
- **Documentos**: bucket privado `inquilinos`, carpeta `aplicantes/{applicant_id}/…` (solo administradores), PDF o imagen de hasta 10 MB, enlaces firmados de 5 minutos.
- **Pantalla «Colocación»**: unidades en colocación con sus aplicantes por etapa, alta rápida, detalle con datos, documentos, checklist, decisión, conversión y entrega.

## Modelo comercial y garantía (Fase 6)
- **Por propietario**: `tipo_comision` (`porcentaje` · `porcentaje_con_tope` · `fija`), `comision_valor` (un % en los dos primeros; MXN en `fija`), `comision_tope` (MXN por liquidación, obligatorio solo con tope) y `comision_colocacion` (MXN). Se capturan en Propietarios. `comision_pct` se conserva como espejo (el valor si es porcentaje; 0 si es fija) para lo que ya lo leía.
- **Las liquidaciones usan el modelo del propietario** (`generate_settlement` → `calcular_comision`, en SQL): porcentaje = % × rentas cobradas; con tope = lo mismo sin pasar del tope; fija = la cuota por liquidación **solo si hubo rentas cobradas**. Cada liquidación guarda una **foto del modelo** (`comision_tipo/valor/tope`): cambiar el modelo después no reescribe liquidaciones ya calculadas (un borrador se recalcula con «Recalcular», y la pantalla avisa que cambió). Detalle, PDF, portal y listas muestran el modelo («5 % (tope $800.00)», «$450.00 fija»).
- **`comision_colocacion` solo se guarda y se muestra**: todavía no se cobra en ninguna liquidación (falta definir cuándo y sobre qué).
- **Por contrato** (solo campos y visualización; **ninguna lógica de pago de garantía**): `tiene_garantia` (antes `garantia_pago`), `proveedor_garantia`, `poliza_numero`, `poliza_vigencia`, junto con el % y el tope en meses que ya existían. Sin garantía, los datos de póliza se descartan. La lista de contratos muestra «Con garantía (póliza hasta …)».

## Qué hace cada pantalla
**Admin**
- **Resumen:** rentas del mes esperadas vs cobradas, morosos con días de atraso, contratos que vencen en 60 días (y los ya vencidos aún «activos»), unidades vacías e incidencias abiertas.
- **Cobranza:** cargos por mes con filtros y totales (aviso de comprobantes por verificar y pagos por conciliar, simulador de depósitos); registrar un pago con comprobante (foto/PDF; no puede exceder el saldo ni ser futuro); ajustar/eliminar un cargo; generar cargos del mes.
- **Gastos:** alta rápida pensada para el celular (cámara o galería), categoría, proveedor y «se cobra al propietario»; solo lectura una vez liquidado.
- **Incidencias:** alta con hasta 5 fotos por envío (10 en total), prioridad y seguimiento de estado.
- **Liquidaciones:** por mes y propietario; calcular, recalcular, marcar pagada, estado de cuenta en PDF.
- **Recordatorios y Configuración:** ver [Automatizaciones](#automatizaciones-crons).
- **Colocación:** ver [Colocación de inquilinos](#colocación-de-inquilinos-fase-5).
- **Catálogos:** propietarios (con acceso al portal: crear/restablecer/revocar contraseña temporal), propiedades, unidades, inquilinos (aval en texto + archivo) y contratos (PDF y garantía de pago).

**Portal del propietario** (solo lectura, `/portal`): sus unidades con estado, inquilino (solo nombre), renta, fin de contrato y cobro del mes; historial de pagos por mes; gastos con comprobante; incidencias con fotos; liquidaciones **pagadas** con PDF.

## Reglas de negocio
**Liquidación** (`src/domain/liquidacion.ts`, base efectivo):
```
neto = rentas cobradas − comisión − gastos atribuibles + saldo anterior
```
- Entra todo pago y gasto cobrable **sin liquidar** con fecha anterior al fin del periodo (un movimiento capturado tarde cae en la siguiente liquidación abierta).
- Comisión = % del propietario × cobrado, al centavo (mitad hacia arriba); se guarda el % usado.
- Solo descuentan los gastos marcados «se cobra al propietario».
- **Neto negativo:** se permite («Saldo a cargo del propietario», sin pago que dispersar) y se **arrastra** a la siguiente.
- **Se cierra en orden:** no se genera ni cierra un periodo con un borrador anterior abierto.
- **Marcar pagada** (`marcar_liquidacion_pagada`, atómica en la base): verifica que los totales sigan vigentes, estampa los pagos y gastos incluidos y congela la liquidación; después nada de eso se edita ni se borra. No existe «reabrir».
- La comisión no calcula IVA.

**Cobranza:** el estado del cargo lo calcula la base (`calcular_estado_cargo`): `pagado` (Σ pagos ≥ monto) · `vencido` (hoy > vence + días de gracia, también con pago parcial) · `parcial` · `pendiente`. Cargo único por (contrato, periodo). Un pago no puede exceder el saldo (con bloqueo de fila). Una unidad solo puede tener un contrato activo, y su estado (rentada/vacía) sigue al contrato activo.

**Dinero y fechas:** `numeric(12,2)` en la base; cálculo en centavos enteros; formato es-MX; «hoy» siempre en `America/Monterrey`.

## Seguridad y privacidad
- **RLS en todas las tablas.** `anon` no accede a nada. El propietario solo lee lo suyo (propiedades → unidades → contratos → cargos → pagos, gastos, incidencias) y **solo liquidaciones pagadas**. La llave `service_role` solo se usa en servidor (crons, creación de accesos, scripts).
- Defensa en profundidad: middleware por rol + `requireAdmin`/`requirePropietario` en los layouts + RLS + filtro explícito por propietario en el portal.
- **El propietario ve el nombre del inquilino, nunca su teléfono, correo, aval ni contrato.** En Storage solo puede leer comprobantes de **gastos** y fotos de incidencias de sus unidades; **no** los comprobantes de pago (traen datos bancarios) ni el PDF del contrato.
- Archivos: tamaño, firma real, nombres saneados, rutas con UUID, enlaces de 5 minutos.
- Crons con secreto en tiempo constante; `/api/health` solo devuelve booleanos; los mensajes de error no revelan si un correo existe.
- Contraseñas temporales: se muestran una sola vez y **el cambio es obligatorio en el primer ingreso**: el usuario queda marcado (`app_metadata.debe_cambiar_password`, que solo escribe el servidor) y el middleware y los guardas (`requireAdmin`/`requirePropietario`) lo mandan a *Mi cuenta* hasta que la cambie; al restablecer una contraseña se vuelve a exigir.

## Pruebas
```bash
npm test               # unitarias (Vitest): cálculo de liquidaciones, generación de cargos, recordatorios, validaciones, acceso, PDF…
npm run typecheck
npm run test:db        # SQL contra Postgres 16 desechable (sin Docker): RLS (rls.sql), funciones/action_log/rol agent (funciones.sql), rieles de cobro (rieles.sql), cola de mensajes (mensajes.sql), colocación (colocacion.sql), modelo comercial (modelo.sql); liquidación y aprobaciones (en funciones.sql); aplica migraciones Y el paquete único
```
**Pruebas de humo** (Playwright + un Supabase **simulado** en `scripts/smoke/`, con RLS emulada para propietarios): `e2e.cjs` (login y roles), `e2e-crud.cjs`, `e2e-ops.cjs`, `e2e-liquidaciones.cjs` (lee el PDF con `pdftotext`), `e2e-portal.cjs`, `e2e-bandeja.cjs`, `e2e-colocacion.cjs`, `e2e-comercial.cjs`, `e2e-aprobaciones.cjs` (arráncala también con `LINK_SIGNING_SECRET`), `e2e-rieles.cjs` (arráncala con `PAYMENT_WEBHOOK_SECRET=secreto-webhook-0123456789abcdef`), `e2e-cron.cjs` y `e2e-esquema.cjs` (base desactualizada: arranca el simulador con `MOCK_SIN_MIGRACION_9=1`).
Para correrlas: `npm run build`, levantar `node scripts/smoke/mock-supabase.mjs` (reiníciala entre suites) y `next start -p 3111` con `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` de relleno y `CRON_SECRET=secreto-de-prueba-0123456789abcdef`; luego `node scripts/smoke/<suite>.cjs <carpeta-de-capturas>`.
Son un simulador: **no** ejercen RLS ni Postgres reales (eso lo cubre `test:db`) ni sustituyen probar contra Supabase de verdad.

## Preparado para después
- **Ingesta de comprobantes** (`src/services/ingesta-comprobantes.ts`): interfaz sin conectar. Flujo previsto: foto → extraer monto/fecha/referencia → sugerir match con un cargo o gasto → **revisión humana** → registrar. Nada se registra solo. Hoy la subida es manual (Cobranza y Gastos) y `IngestaManual` cumple el contrato sin extraer nada.
- **Garantía de pago:** el contrato guarda `garantia_pago` (sí/no), `garantia_pct` y `garantia_tope_meses`; sin lógica de negocio todavía.

## Pendiente de validar
Todo el desarrollo se hizo sin acceso a un Supabase ni a un Railway reales. Antes de operar, haz una pasada con tus cuentas:
1. Aplicar las migraciones y crear el admin (arriba) y comprobar `/api/health`.
2. Entrar como admin; crear un propietario y darle acceso; entrar como ese propietario y confirmar que solo ve lo suyo.
3. Subir un comprobante y un PDF de contrato (Storage real) y abrirlos con su enlace.
4. Crear un contrato activo, ejecutar `npm run cron:diario` y revisar que genera el cargo; registrar un pago.
5. Generar y cerrar una liquidación y descargar el PDF.
