# Anzu Rentas

Administración de propiedades en renta (México): cobramos al inquilino, administramos la unidad y liquidamos al
propietario cada mes. Comisión = % de la renta cobrada (por propietario; por defecto 5 %).

> Estado: **paso 6 de 7** — portal del propietario (+ guía de deploy y diagnóstico). Falta el paso 7: crons. (El README se completa en el paso 7.)

## Deploy en Railway

Orden recomendado (la app compila aunque falte configuración, pero **no abre** hasta completarla):

**1. Supabase (nube)**
1. Crea un proyecto en [supabase.com](https://supabase.com). En *Project Settings → API Keys* copia la **Project URL**, la **publishable key** (`sb_publishable_…`) y la **secret key** (`sb_secret_…`). Las llaves clásicas (`anon` / `service_role`, pestaña *Legacy API keys*) también sirven; la app acepta ambos tipos.
2. En *Authentication → Providers → Email* desactiva el registro público (*Allow new users to sign up*): los usuarios los crea el admin.
3. Crea las tablas, reglas de seguridad y buckets **sin instalar nada**: abre *SQL Editor → New query*, pega **todo** el contenido de [`supabase/aplicar-en-sql-editor.sql`](supabase/aplicar-en-sql-editor.sql) y pulsa *Run* (una sola vez, en un proyecto vacío). Va dentro de una transacción: si algo falla, no se aplica nada y puedes reintentar. **No ejecutes `seed.sql`**: crea usuarios con contraseña conocida.
   - Alternativa con el CLI: `supabase link --project-ref <ref>` y `supabase db push`.
   - El archivo se genera con `npm run db:bundle` desde `supabase/migrations/` (una prueba falla si se desactualiza).

**2. Railway — variables** (*Service → Variables*, antes del primer deploy; si las agregas después, vuelve a desplegar)

| Variable | Valor | Obligatoria |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` (con `https://`) | **sí** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | la **publishable key** (o la `anon`) | **sí** |
| `SUPABASE_SERVICE_ROLE_KEY` | la **secret key** (o la `service_role`). **Secreta**, solo servidor | para crear accesos de propietarios y para los crons |
| `CRON_SECRET` | cadena aleatoria de ≥ 16 caracteres | para los crons |

Railway detecta Next.js solo: compila con `npm run build` y arranca con `npm run start` (usa el `PORT` que Railway asigna).

**3. Crear el primer administrador** (sin esto nadie puede entrar):
- **Sin terminal:** en Supabase → *Authentication → Users → Add user → Create new user* (tu correo y una contraseña, con **Auto Confirm User** marcado). Luego, en *SQL Editor*:
  ```sql
  insert into public.profiles (id, rol, nombre)
  select id, 'admin', 'Tu Nombre' from auth.users where email = 'tucorreo@dominio.com';
  ```
- **Con terminal** (con las variables en tu `.env.local`): `npm run crear-admin -- tucorreo@dominio.com "Tu Nombre"`. Es idempotente y no convierte a un propietario en admin.

**4. Verifica** abriendo `https://<tu-app>.up.railway.app/api/health`:

| Respuesta | Significa |
|---|---|
| `200` `{"ok":true,…}` | Todo listo: variables, Supabase y migraciones |
| `503` + `Falta NEXT_PUBLIC_…` | Variable ausente en Railway → agrégala y redespliega |
| `503` + `Inválida NEXT_PUBLIC_SUPABASE_URL` | Falta `https://` o está mal escrita |
| `503` + `No se pudo conectar a Supabase` | URL de otro proyecto o proyecto pausado (los gratuitos se pausan por inactividad) |
| `503` + `Las migraciones no están aplicadas` | Falta `supabase db push` |
| `503` + `No existe ningún administrador` | Falta tu fila en `profiles` (paso 3 de arriba) |
| `esquema: null` | No hay `SUPABASE_SERVICE_ROLE_KEY`, así que no se pudo verificar |

Mientras falte configuración, **todas** las páginas muestran «Falta configurar la aplicación» (HTTP 503) con la lista de lo que falta; el detalle también queda en los *Deploy Logs* de Railway (`[config] La app no puede arrancar…`).
`/api/health` solo devuelve booleanos, nunca valores de variables. Una vez estable, puedes ponerlo como *Healthcheck Path* en Railway → *Settings*.

**Si al iniciar sesión dice «Tu usuario aún no tiene acceso»:** el correo y la contraseña son correctos, pero ese usuario no tiene fila en `public.profiles`
(crearlo en *Authentication → Users* no la crea). En *SQL Editor* revisa cuál es tu caso:
```sql
select u.email, p.rol from auth.users u left join public.profiles p on p.id = u.id order by u.created_at desc;
```
- `rol` vacío (null) → te falta el perfil: ejecuta el `insert … select id, 'admin', …` del paso 3 con tu correo exacto.
- Error `relation "public.profiles" does not exist` → no se aplicó el SQL de las migraciones (paso 1).

Si en su lugar dice **«No pudimos verificar tu acceso por un problema del sistema»**, la app no pudo *leer* `profiles` (permisos o esquema): el motivo exacto queda en los *Deploy Logs* de Railway (`[login] no se pudo leer profiles: …`).

**Si al abrir la app ves «Internal Server Error» (500):** en versiones anteriores a este cambio era la causa más común (variables ausentes). Revisa *Deploy Logs* y `/api/health`.

## Base de datos

```
supabase/
  migrations/
    20260101000001_schema.sql    tablas, enums, triggers (estado de cargos, congelamiento de liquidaciones)
    20260101000002_rls.sql       helpers de rol, políticas RLS, vista portal_contratos, privilegios
    20260101000003_storage.sql   buckets privados + políticas de Storage
    20260101000004_sync_estado_unidad.sql   la unidad pasa a rentada/vacía según su contrato activo
    20260101000005_cobranza_reglas.sql      un pago no excede el saldo del cargo; incidencias.resuelta_en automática
    20260101000006_liquidaciones.sql        vistas de movimientos liquidables + marcar_liquidacion_pagada() atómica
    20260101000007_storage_propietario.sql  el propietario solo lee comprobantes de GASTOS y fotos de incidencias
    20260101000008_service_role.sql         privilegios explícitos de service_role (crons, accesos, /api/health)
  aplicar-en-sql-editor.sql      todas las migraciones en un archivo, para pegar en el SQL Editor (generado)
  seed.sql                       DATOS FICTICIOS (2 propietarios, 3 propiedades, 8 unidades)
  tests/                         pruebas SQL de RLS/triggers + runner sin Docker
```

### Con Supabase CLI (Docker)
```bash
supabase start
supabase db reset        # aplica migraciones + seed
```

### Sin Docker (Postgres desechable, simula roles/auth/storage de Supabase)
```bash
bash supabase/tests/run-local.sh     # si eres root: su postgres -c "bash supabase/tests/run-local.sh"
```

### Seed de demo (⚠ solo local)
Todo lleva el prefijo `[FICTICIO]`. Usuarios (contraseña `demo-anzu-2026`):

| Rol | Correo |
|---|---|
| admin | `admin@demo.anzu.test` |
| propietario (María, 5 %) | `maria.garza@demo.anzu.test` |
| propietario (Jorge, 4.5 %) | `jorge.salinas@demo.anzu.test` |

No ejecutes `seed.sql` en producción. Fechas relativas a hoy: 3 meses de cargos, un moroso (Depto 102),
un pago parcial vencido (Depto 201), un contrato por vencer (Casa 2) y liquidaciones de hace 2 meses
(María pagada y congelada; Jorge en borrador).

### Convenciones de Storage
`comprobantes/{unidad_id}/pagos|gastos/…`, `contratos/{unidad_id}/…`, `incidencias/{unidad_id}/…`,
`inquilinos/{inquilino_id}/…` (solo admin). El primer segmento decide qué propietario puede leer el archivo.

### Reglas que vive la base de datos
- Estado del cargo: `calcular_estado_cargo()` — pagado / vencido (hoy > vence + días de gracia) / parcial / pendiente.
- `cargos` único por (contrato, periodo): la generación mensual es idempotente.
- Una unidad solo puede tener un contrato `activo`.
- Pagos y gastos con `liquidacion_id`, y liquidaciones `pagada`, no se editan ni se borran.
- `actualizar_estados_cargos()` (cron) solo es ejecutable con `service_role`.

## App (Next.js)

```bash
cp .env.example .env.local      # llena URL y llaves de `supabase status`
npm install
npm run dev                     # http://localhost:3000
npm test                        # vitest: acceso por rol, dinero/fechas es-MX
npm run typecheck
```

### Auth y roles
- Login con correo y contraseña (Supabase Auth). No hay registro público: el admin crea usuarios.
- Cada usuario de Auth necesita una fila en `profiles` (`rol` = `admin` | `propietario`; propietario además lleva `propietario_id`).
  Un usuario **sin perfil** no entra a nada (se cierra su sesión).
- `src/middleware.ts` refresca la sesión y aplica `src/domain/acceso.ts`: sin sesión → `/login?next=…`;
  `/admin/*` solo admin; `/portal/*` solo propietario; `/` y `/login` llevan al inicio del rol.
- Defensa en profundidad: los layouts vuelven a validar (`requireAdmin` / `requirePropietario`) y **RLS decide qué datos se ven**.
- `next=` solo acepta rutas internas del área del rol (sin open-redirect).
- Las llaves `service_role` solo se usan en servidor (`src/lib/supabase/admin.ts`, marcado `server-only`).

### CRUD de admin (paso 3)
`/admin/{propietarios,propiedades,unidades,inquilinos,contratos}`: lista, alta, edición y borrado. Validación con zod
(`src/lib/validation/`), mensajes en español, errores por campo y conservación de lo capturado.
- **Propietarios**: CLABE con dígito verificador, RFC, comisión (por defecto la de `configuracion`). Desde el detalle,
  «Acceso al portal» crea el usuario de Auth + perfil con una **contraseña temporal que se muestra una sola vez**
  (requiere `SUPABASE_SERVICE_ROLE_KEY`), la restablece o revoca el acceso. El correo de acceso sigue al del propietario.
  Cada usuario puede cambiar su contraseña en `/cuenta`.
- **Unidades**: `rentada` no se captura a mano; la fija el contrato activo (trigger de la migración 4).
- **Contratos**: PDF opcional (bucket `contratos/{unidad_id}/…`); la unidad no cambia al editar. Garantía de pago (sí/no, %, tope en meses)
  solo se captura, sin lógica. La lista marca «Vence en N d» a ≤ 60 días.
- **Archivos**: se valida tamaño (10 MB) y la **firma real** del archivo (no la extensión); ruta con UUID y nombre saneado; enlaces firmados de 5 min.
- Borrar algo con registros relacionados se bloquea con un mensaje claro (las FK no tienen cascada).

### Operación diaria (paso 4)
- **Dashboard** (`/admin`): rentas del mes esperadas vs cobradas (con barra de avance), morosos con días de atraso (agrupados por contrato),
  contratos que vencen en 60 días (y los ya vencidos que siguen «activos»), unidades vacías e incidencias abiertas.
  La lógica es pura y está probada en `src/domain/cobranza.ts`; todo en centavos enteros.
- **Cobranza** (`/admin/cobranza`): cargos por mes (← →) con filtro por estado y totales. En el detalle del cargo se **registra el pago**
  con comprobante (foto/PDF): no puede exceder el saldo ni ser futuro, y el estado del cargo lo recalcula la base. Se pueden quitar pagos
  (salvo los ya liquidados).
- **Gastos** (`/admin/gastos`): alta rápida pensada para el celular (el selector de archivo ofrece cámara o galería), categoría, proveedor y
  «se cobra al propietario». Los gastos de una liquidación pagada quedan en solo lectura. La unidad no cambia al editar.
- **Incidencias** (`/admin/incidencias`): alta con hasta 5 fotos por envío (10 en total), prioridad y estado
  (abierta → en proceso → resuelta → cerrada). La fecha de resolución la pone la base. Por defecto la lista muestra las abiertas, urgentes primero.
- Los cargos del mes se generan con el cron del paso 7; mientras tanto, el seed ya trae 3 meses.

### Liquidación mensual (paso 5)
`/admin/liquidaciones`: por mes (por defecto el anterior) se **genera** la liquidación de cada propietario, se revisa y se **marca pagada**.

```
neto = rentas cobradas − comisión − gastos atribuibles + saldo anterior
```
- **Base efectivo:** cuenta todo pago y gasto cobrable *sin liquidar* con fecha anterior al fin del periodo. Un movimiento capturado tarde
  no se pierde: cae en la siguiente liquidación abierta.
- **Comisión** = % del propietario × cobrado, al centavo (mitad hacia arriba). Se guarda el % usado (snapshot).
- **Gastos atribuibles:** solo los marcados «se cobra al propietario»; los que absorbe Anzu no aparecen.
- **Neto negativo** (gastos > cobrado): se permite, se muestra como «Saldo a cargo del propietario», no hay pago que dispersar
  («Cerrar liquidación») y se **arrastra** como saldo anterior a la siguiente.
- **Orden:** no se genera ni se cierra un periodo si hay un borrador anterior abierto (evita contar dos veces y arrastrar mal).
- **Borrador:** se puede recalcular y eliminar; si cambian los movimientos, la pantalla avisa «desactualizada».
- **Marcar pagada** (`marcar_liquidacion_pagada`, atómico en la base): verifica que los totales sigan vigentes, estampa los pagos y gastos
  incluidos y congela la liquidación. Después nada de eso se puede editar ni borrar.
- **PDF** (`/api/liquidaciones/{id}/pdf`, `@react-pdf/renderer`): estado de cuenta con cobros, gastos y resumen; paginado, CLABE solo con
  terminación; los borradores salen rotulados «BORRADOR». Lo comparten admin y portal: el acceso lo decide RLS (el propietario solo ve las pagadas).
- Cálculo en `src/domain/liquidacion.ts` (centavos enteros, con pruebas); la identidad del neto la garantiza un CHECK de la base.

### Portal del propietario (paso 6)
Solo lectura, móvil primero. Rutas `/portal/*`; los datos salen con la **sesión del propietario**, así que RLS decide qué ve
(más un filtro explícito por propietario como segunda barrera).

| Pantalla | Qué muestra |
|---|---|
| Mis unidades (`/portal`) | Unidades por propiedad con estado, inquilino (solo nombre), renta, fin de contrato (y aviso a ≤ 60 días), cobro del mes (pagado/parcial/vencido con saldo), cobrado vs esperado y última liquidación **pagada** |
| Pagos (`/portal/pagos`) | Por mes: renta de cada unidad con su estado y los pagos recibidos (por liquidar / liquidado) |
| Gastos (`/portal/gastos`) | Por mes: todos los gastos de sus unidades con comprobante; distingue «se descontará», «descontado en liquidación» y «lo absorbe Anzu» |
| Incidencias (`/portal/incidencias`) | Abiertas por defecto (o todas) con prioridad, estado y fotos |
| Liquidaciones (`/portal/liquidaciones`) | Solo las pagadas, con desglose y **PDF** descargable |

**Privacidad (decisión de diseño):** el propietario ve el *nombre* del inquilino, nunca su teléfono, correo, aval ni contrato. En Storage solo
puede leer comprobantes de **gastos** y fotos de incidencias de sus unidades; **no** los comprobantes de pago de los inquilinos (traen datos
bancarios) ni el PDF del contrato (migración 7, probada en SQL). Si prefieres mostrar los comprobantes de pago, es un cambio de una línea en esa política.

### Pruebas de humo (sin Supabase real)
`scripts/smoke/` levanta un Supabase falso (Auth + mini PostgREST en memoria + Storage) y maneja la app con Playwright en vista móvil y escritorio:
`e2e.cjs` (login y roles), `e2e-crud.cjs` (CRUD) `e2e-ops.cjs` (dashboard, cobranza, gastos, incidencias) `e2e-liquidaciones.cjs` (liquidaciones y PDF; lee el PDF con `pdftotext`) y `e2e-portal.cjs` (portal; el simulador emula RLS de propietario y verifica que no se ve lo de otro). Es un simulador: no ejerce RLS ni Postgres real (eso lo cubre `npm run test:db`).
Requiere Playwright disponible. Tres terminales (o en segundo plano):
```bash
node scripts/smoke/mock-supabase.mjs
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npm run build && \
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npx next start -p 3111
node scripts/smoke/e2e.cjs /tmp       # el argumento es la carpeta de capturas
node scripts/smoke/e2e-crud.cjs /tmp  # reinicia el mock entre corridas; define también SUPABASE_SERVICE_ROLE_KEY=cualquier-valor
node scripts/smoke/e2e-ops.cjs /tmp
node scripts/smoke/e2e-liquidaciones.cjs /tmp
node scripts/smoke/e2e-portal.cjs /tmp
```
No sustituye probar contra Supabase real.
