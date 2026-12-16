# Plan de corte: de Supabase a MongoDB Atlas

> **Estado: PAUSADA (decisión del dueño del proyecto).** Se decidió mantener Supabase como única base de datos. El código de MongoDB queda en `src/lib/db/` sin activar y no afecta a la app; no existe `DB_PROVIDER` ni variables de Mongo en producción. Este documento se conserva como referencia por si se retoma.

> Estado: **propuesta para aprobar**. No se ha cambiado ninguna pantalla. Complementa `docs/fase-0-mongodb.md` (diseño y capa de datos ya entregada).

## 1. Resumen y recomendación

- **Estrategia: un solo corte, con ensayos.** Las pantallas no se pueden cambiar entidad por entidad (las funciones SQL y las llaves foráneas cruzan contratos, cargos, pagos y liquidaciones). Se prepara todo detrás de un interruptor (`DB_PROVIDER=supabase|mongo`, hoy `supabase`), se ensaya completo en un ambiente de pruebas con una copia de producción, y se corta en una **ventana de mantenimiento corta** (≈ 2 h).
- **Reversible hasta reabrir.** Supabase no se toca durante el corte. Si algo falla antes de reabrir, se regresa el interruptor y no se pierde nada. Después de reabrir y operar con Mongo hay datos nuevos solo ahí; ver §8.
- **Lo que ya está hecho:** repositorios Mongo + Supabase con las mismas reglas de negocio para contratos, cargos, pagos, gastos, liquidaciones, incidencias, colocación, mensajes, bitácora y recordatorios (303 pruebas, todo con dobles en memoria); exportación idempotente con verificación; piloto de Auth.js (sin montar) y de almacenamiento R2 (sin montar).
- **Lo que falta y es el grueso del trabajo:** (a) **ensamblar** los repositorios con el driver real y probarlos contra un Atlas real; (b) las **lecturas compuestas** que hoy hacen las pantallas con joins de PostgREST (≈ 163 llamadas en 66 archivos); (c) autenticación, archivos y n8n; (d) ensayos y runbook.

## 2. Lo que tienes que preparar (en este orden)

| # | Qué | Quién | Cuándo |
|---|---|---|---|
| 1 | Clúster **Atlas** (≥ M10: necesita *replica set* para transacciones), región cercana a Railway, copias de seguridad continuas activadas | tú | antes del hito M1 |
| 2 | Tres usuarios de base de datos: **app** (rol personalizado: `readWrite` en todo salvo `accionesLog`, donde solo `insert` y `find`), **migración** (puede escribir más; solo para exportar), **pruebas** (base `anzu_test`) | tú, yo te doy los comandos | M1 |
| 3 | Lista de IP permitidas en Atlas (las de salida de Railway, o 0.0.0.0/0 con usuario fuerte mientras no tengas IP fija) | tú | M1 |
| 4 | Variables en Railway (servicio web **y** ambiente de pruebas): `MONGODB_URI`, `MONGODB_DB`, `AUTH_SECRET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `AGENT_API_KEYS` (te digo cómo generarlas). **Nunca en el chat ni en git** | tú | M1 (Mongo) / M4 (R2, Auth) |
| 5 | Bucket privado en **Cloudflare R2** | tú | M4 |
| 6 | **Segundo servicio en Railway («staging»)** apuntando a Atlas (base de ensayo) y a un bucket R2 de ensayo | tú | M2 |
| 7 | Decisión de **contraseñas** (ver §9, decisión 1) | tú | M4 |
| 8 | Quién edita los flujos de **n8n** y cuándo (ver §5, W6) | tú | M5 |

## 3. Trabajo de código pendiente (workstreams)

### W1 · Raíz de composición e integración con Atlas real *(L)*
Hoy cada repositorio recibe «puertos» (transacción, reloj, umbral de gastos, token, bitácora…), pero **nadie los ensambla con el driver real**. Se construye `crearRepositorios(db, cliente)` (un solo lugar) que devuelve todos los repositorios con: transacciones de Atlas por área, `hoy()` en America/Monterrey, `diasGracia` y `umbral` desde `configuracion`, `pagadoPorCargoMongo`, `tieneDependientes`, bitácora de contratos, y la fábrica que elige Supabase o Mongo según `DB_PROVIDER`. Incluye:
- Suite de **integración contra Atlas real** (base `anzu_test`, se limpia al terminar): transacciones, conflictos de escritura entre pagos simultáneos, índices únicos parciales, validador y rol de solo inserción de `accionesLog`, reintentos 11000. **Es el primer punto de control: nada de lo demás avanza si esto falla.**
- Ejecutar el script de exportación contra una copia real de Supabase y comparar huellas.

### W2 · Lecturas compuestas («read models») *(L)*
Las pantallas leen con joins (`cargos → contratos → unidades → propiedades`, saldos desde `pagos(monto)`, `portal_contratos`, `v_pagos_liquidables`, etc.). En Mongo se resuelven con documentos desnormalizados y consultas explícitas. Se agregan métodos de lectura a cada repositorio (misma interfaz para ambos proveedores) y **pruebas de paridad**, por módulo:
1. Catálogos y opciones (propietarios, propiedades, unidades, inquilinos, contratos; `opciones.ts`).
2. Cobranza (listado, detalle, pendientes, simulador, recordatorios) y estado de cuenta (`/api/estado-cuenta/[token]`).
3. Gastos, liquidaciones y su PDF (`/api/liquidaciones/[id]/pdf`), aprobación por enlace (`/aprobar/[token]`).
4. Incidencias, colocación, mensajes.
5. Panel de administración (`/admin`) y **portal del propietario** (`/portal/*`): aquí el aislamiento por propietario es lo más delicado; se prueba cada pantalla con un propietario ajeno.
Después se cambian las ≈ 66 pantallas/acciones para que pidan los repositorios a la fábrica en lugar de usar `supabase.from/rpc`. Se hace módulo por módulo, siempre con `DB_PROVIDER=supabase` por defecto (producción no cambia hasta el corte).

### W3 · Autenticación *(M)*
- Colección `usuarios` (`_id` = **el mismo uuid** que `auth.users.id`, para que la historia —`registradoPor`, `pagadaPor`, `aprobadoPor`, bitácora— siga apuntando a la misma persona), `email`, `passwordHash`, `rol`, `propietarioId`, `nombre`. Índices únicos: `email` y `propietarioId` (parcial), igual que `profiles`.
- Auth.js (v5, sesión JWT de 8 h, ya probada en el piloto) montado en la app; el **middleware** deja de consultar la base en cada petición (lee el rol del JWT), así que un cambio de rol o la baja de un acceso se aplica al cerrar sesión o a más tardar en 8 h; la baja de acceso además se revisa en cada acción de servidor (`requireAdmin`/`requirePropietario`).
- Se reescriben: `login`, `cuenta` (cambiar contraseña), `acceso-actions` (crear/restablecer/desactivar el acceso de un propietario), script `crear-admin`, `/api/health`, `estadoConfig` (valida las variables nuevas).
- Nuevo: **límite de intentos de inicio de sesión** (colección con expiración automática; hoy lo hace Supabase Auth).
- Efecto esperado y comunicado: **todas las sesiones se cierran en el corte** (todos vuelven a iniciar sesión una vez).

### W4 · Archivos (R2) *(M)*
- `lib/archivos.ts` pasa al puerto de almacenamiento ya hecho (`src/lib/storage`): rutas idénticas a las actuales (las rutas guardadas en los documentos siguen valiendo, **no hay que reescribir datos**), URLs firmadas de ≤ 15 min.
- Script de migración de objetos: copia cada bucket privado de Supabase Storage (`comprobantes` y los que declaran las migraciones 3, 7 y 17) a R2 **conservando la ruta**, idempotente, y verifica conteo, tamaño y suma de verificación. Se corre en cada ensayo y una vez más en el corte (solo lo nuevo).

### W5 · Webhook de pagos, crons y servicios *(M)*
`/api/webhooks/pagos`, los tres crons (`generar-cargos`, `actualizar-vencidos`, `diario`), `services/pagos/procesar`, `services/mensajeria/enviar` y la ingesta de comprobantes pasan a los repositorios. Los crons ya son idempotentes; el webhook es idempotente por referencia. Se actualizan sus pruebas de humo.

### W6 · API HTTP para n8n *(M)*
n8n **deja de conectarse a Postgres** como rol `agent`. Se exponen endpoints protegidos con una llave por agente (guardada con hash, rotable, con límite de peticiones y registro con actor `agent:n8n`):

| Endpoint | Equivale a |
|---|---|
| `GET /api/agente/cargos-vencidos` | `list_overdue_charges()` |
| `POST /api/agente/mensajes` | `queue_message(...)` (solo crea **borradores**; un humano aprueba) |
| `POST /api/agente/incidencias` | `create_incident(...)` |
| `POST /api/agente/liquidaciones` | `generate_settlement(...)` |

Todo lo demás responde 403 (la lista permitida vive en `src/lib/db/agente.ts` y una prueba la compara con los permisos actuales). **Cambio del lado de n8n:** sustituir los nodos de Postgres por nodos HTTP (URL + encabezado `Authorization`). Yo te entrego la tabla de equivalencias con ejemplos de petición/respuesta. Se mantiene el modo de simulación («dry-run») para probar sin efectos.

### W7 · Cierre y limpieza *(S, 30 días después del corte)*
Quitar `@supabase/*`, el rol `agent`, las migraciones como fuente de esquema (pasan a ser archivo histórico; el «esquema» de Mongo = índices + validador + estos repositorios), `mock-supabase` y las claves de Supabase; **rotar** `SUPABASE_SERVICE_ROLE_KEY` y la contraseña de la base antes de apagar el proyecto.

## 4. Hitos y puntos de control (cada uno se entrega y tú lo apruebas)

| Hito | Contenido | Punto de control (sin esto no se sigue) |
|---|---|---|
| **M1** | W1: raíz de composición + integración con Atlas real + exportación real | Suite de integración verde en Atlas; exportación con huellas idénticas; transacciones y rol de solo inserción comprobados |
| **M2** | W2 parte 1–3 (catálogos, cobranza, gastos/liquidaciones/PDF/estado de cuenta) + staging | Paridad de lecturas; flujo financiero completo en staging con `DB_PROVIDER=mongo` |
| **M3** | W2 parte 4–5 (incidencias, colocación, mensajes, panel, portal) + W5 (webhook/crons) | Todas las pantallas operan en staging; aislamiento de propietarios verificado pantalla por pantalla |
| **M4** | W3 (auth) + W4 (R2) | Inicio de sesión, cambio de contraseña, alta/baja de acceso, subida/descarga de archivos en staging |
| **M5** | W6 (API n8n) + flujos de n8n apuntados a staging | Flujos de n8n corren en simulación contra staging sin tocar producción |
| **M6** | **Ensayo general #1** (copia de producción → staging, cronometrado) y **#2** (con correcciones) | Verificaciones de §7 en verde dos veces seguidas; tiempo total medido; revisión de aceptación por rol |
| **M7** | **Corte** (§6) | Verificaciones post-corte en verde; ventana de vigilancia |
| **M8** | W7 a los 30 días | Cero incidentes abiertos atribuibles a la migración |

Orden de entregas: M1 → M2 → M3 → M4 → M5 → M6. Cada una la subo a la rama y te presento resultados; no avanzo sin tu «aprobado».

## 5. Ambientes

- **Producción** (hoy): Railway web + Supabase. No cambia hasta el corte.
- **Staging**: segundo servicio en Railway, base `anzu_staging` en el mismo clúster, bucket R2 de ensayo, `DB_PROVIDER=mongo`. Se alimenta con una **copia** de Supabase (solo lectura sobre producción) en cada ensayo.
- **Pruebas automáticas**: base `anzu_test`, la usa la suite de integración.
- Las pruebas de humo actuales (`scripts/smoke`, hoy contra un Supabase simulado) se reescriben para correr contra staging.

## 6. Runbook del día del corte

**Cuándo:** noche de sábado a domingo, **lejos del ciclo de cobro** (evitar del día 28 al 6 de cada mes, el día de generación de cargos y la fecha de liquidación). Duración estimada de la ventana: 2 h (los datos son pequeños; el ensayo #2 fija el tiempo real).

**T-7 días:** ensayo #2 aprobado; anunciar la ventana a usuarios (aviso de cierre de sesión y de que cambia el acceso a la plataforma, **no** las contraseñas si se migran hashes); congelar cambios de código salvo correcciones del corte; confirmar quién tiene n8n.
**T-1 día:** respaldo completo de Supabase (volcado de la base + copia de los buckets) guardado fuera de Supabase; verificar que el respaldo restaura en una base vacía; confirmar copias de seguridad de Atlas activas; recordar a quien opera que ese día no se capture nada de noche.
**T-0 (ventana):**

| Paso | Acción | Tiempo | Responsable |
|---|---|---|---|
| 1 | Activar **modo mantenimiento** (página 503 con aviso; webhook de pagos responde 503 para que el proveedor reintente; crons pausados; flujos de n8n pausados) | 5 min | yo/tú |
| 2 | Verificar que no hay escrituras en curso (bitácora sin movimiento 5 min) | 5 min | yo |
| 3 | **Respaldo final** de Supabase (base + archivos nuevos desde el último) | 10 min | tú |
| 4 | **Exportar** a Atlas (`anzu_rentas`, vacía) + migrar usuarios y archivos | 20 min | yo |
| 5 | **Verificar** (§7): conteos, huellas, invariantes financieras, informe por propietario | 15 min | yo |
| 6 | **Punto de decisión «go / no-go»** con tu visto bueno | — | tú |
| 7 | Cambiar variables en Railway: `DB_PROVIDER=mongo` (+ las de Auth y R2) y redesplegar | 10 min | tú |
| 8 | Pruebas de humo en producción (inicio de sesión de admin y de un propietario de prueba, ver cobranza, registrar y borrar un pago de prueba, subir/bajar un archivo, `/api/health`) | 15 min | yo/tú |
| 9 | Reanudar crons y n8n apuntando a los nuevos endpoints (en simulación primero); quitar mantenimiento | 10 min | yo/tú |
| 10 | **Ventana de vigilancia** de 48 h: revisar errores, bitácora, conciliación diaria contra el respaldo | — | yo |

**Después:** Supabase queda **intacto y sin uso** (solo lectura de consulta) 30 días.

## 7. Verificaciones (en cada ensayo y en el corte)

1. **Conteos y huellas** por colección (ya implementado: aborta si algo no coincide).
2. **Integridad referencial** (ya no la impone la base): cada cargo con contrato, cada pago con cargo, cada contrato con unidad e inquilino, cada gasto/incidencia/aplicante con unidad, cada liquidación con propietario. Cero huérfanos.
3. **Invariantes financieras:** para cada cargo, estado = f(pagos, vencimiento, gracia); para cada liquidación, `neto = cobrado − comisión − gastos + saldo anterior`; un solo contrato activo por unidad; CLABE única; pagos de liquidaciones pagadas con su `liquidacionId`.
4. **Conciliación por propietario y mes:** total cobrado, comisiones, gastos y neto de Supabase **contra** Mongo, en pesos al centavo. Se imprime un informe que revisas tú.
5. **Aislamiento:** cada propietario de prueba solo ve lo suyo (portal), y no ve aplicantes, mensajes ni bitácora.
6. **Archivos:** conteo y suma de verificación origen vs. destino; abrir 5 comprobantes al azar.
7. **Aceptación por rol:** lista de comprobación corta para admin y propietario (la entrego en M6).

## 8. Reversa

- **Antes del paso 7** (sin reabrir): no pasa nada; se descarta Atlas y se levanta el mantenimiento. Cero pérdida.
- **Del paso 7 al 9 (sin operar aún):** regresar `DB_PROVIDER=supabase` y las variables previas, redesplegar; Supabase está intacto. Cero pérdida.
- **Ya operando con Mongo (después de reabrir):** los datos nuevos solo existen en Mongo. Se define un **punto de no retorno a las 24 h o con el primer pago real conciliado, lo que ocurra primero**. Antes de eso, una reversa implica **perder o recapturar a mano** lo capturado desde la reapertura (será poco; se lista desde la bitácora). Después se corrige hacia adelante.
- **Opcional (no incluido, lo cotizo si lo quieres):** un script «Mongo → Supabase» para devolver también los datos nuevos. Recomiendo **no** construirlo: añade riesgo y la ventana es corta.

## 9. Decisiones que necesito de ti

1. **Contraseñas.** *A)* Migrar los hashes (bcrypt, compatibles con Auth.js): nadie cambia nada, pero requiere una conexión SQL de **solo lectura** a Supabase una vez (cadena de conexión que pondrías tú en una variable temporal) — **recomendado**. *B)* Restablecer: se envía un enlace a cada persona (pocas cuentas hoy).
2. **Fecha de la ventana** (y un respaldo de fecha por si se pospone).
3. **Región y tamaño de Atlas.** Propongo **M10** en la misma región que tu servicio de Railway (≈ US$60/mes; tus ~US$500 en créditos cubren con holgura más de un año).
4. **Staging:** ¿creas el segundo servicio en Railway? (Es lo que hace creíbles los ensayos.)
5. **Webhook de pagos:** ¿ya hay un proveedor real conectado o sigue el simulador? Si es real, confirma su política de reintentos para el 503 de la ventana.
6. **n8n:** ¿quién actualiza los flujos (nodos Postgres → HTTP)? Puedo preparar la guía y los flujos de ejemplo.
7. **Retención de Supabase:** ¿30 días en modo consulta, o más?
8. ¿Quieres la **reversa con datos nuevos** (script Mongo → Supabase)? Recomiendo que no.

## 10. Riesgos y cómo se cubren

| Riesgo | Mitigación |
|---|---|
| Las transacciones de Atlas se comportan distinto a los dobles de prueba | M1 las prueba contra Atlas real antes de seguir; reintentos y conflictos cubiertos con pruebas de concurrencia |
| Lecturas con joins más lentas o con datos faltantes | Documentos desnormalizados + índices; pruebas de paridad por pantalla; ensayo con volumen real |
| Pérdida del aislamiento por propietario (antes lo imponía RLS) | Todo filtro pasa por `filtroDeAlcance`; pruebas de propietario ajeno en cada pantalla del portal; revisión de seguridad específica antes de M6 |
| Hashes de contraseña incompatibles | Se verifica en el ensayo con una cuenta real; plan B: restablecer |
| Cambio de rol/baja de acceso tarda en aplicarse (JWT) | Revalidación en acciones de servidor; sesión de 8 h; cierre de todas las sesiones en el corte |
| n8n escribe en Supabase por error durante o después del corte | Se pausa en el paso 1; las credenciales del rol `agent` se revocan en el paso 9 |
| Datos capturados entre la exportación y el cambio | Mantenimiento: nadie escribe entre el paso 1 y el 9 |
| Fechas/zonas horarias | Fechas como texto ISO; «hoy» siempre en America/Monterrey (misma regla que `hoy_mx()`); prueba específica en los límites de día |
| Dinero con decimales | Enteros en centavos en todos los documentos; conciliación al centavo |
| Secretos en el código o el chat | Solo variables de Railway; rotación de claves de Supabase al final |

## 11. Qué sigue si apruebas

Empiezo por **M1** (raíz de composición + pruebas de integración contra Atlas real). Para arrancarlo necesito de ti solo lo de la tabla de §2, filas 1–4 (clúster, usuarios, lista de IP y las variables `MONGODB_URI`/`MONGODB_DB` en Railway), y la decisión 1 puede esperar a M4.
