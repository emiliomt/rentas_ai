# Fase 0 — Diseño de la migración Supabase → MongoDB Atlas

> **Estado: PAUSADA (decisión del dueño del proyecto).** Se decidió mantener Supabase como única base de datos. El código de MongoDB queda en `src/lib/db/` sin activar y no afecta a la app; no existe `DB_PROVIDER` ni variables de Mongo en producción. Este documento se conserva como referencia por si se retoma.

Estado: **propuesta para aprobar**. No se ha cambiado código. Supabase sigue siendo la fuente de verdad.

## 1. Qué hace hoy Supabase en Anzu Rentas

| Capacidad | Dónde vive hoy | Tamaño aprox. |
|---|---|---|
| Datos relacionales (propietarios, propiedades, unidades, contratos, inquilinos, cargos, pagos, gastos, liquidaciones, incidencias, applicants, mensajes) | Postgres, 18 migraciones | ~3,000 líneas SQL |
| **Lógica de dinero y estados** (generar cargos, registrar pago, liquidaciones, aprobaciones, comisión, colocación) | ~35 funciones `SECURITY DEFINER`, llamadas por RPC desde la app y n8n | núcleo del riesgo |
| Aislamiento por propietario | RLS en todas las tablas + vistas `portal_*` | |
| Rol `agent` (n8n) | `EXECUTE` solo sobre funciones permitidas + lectura de vistas | |
| Auth | Supabase Auth + `profiles` (admin / propietario) | |
| Archivos | Storage privado, URLs firmadas cortas | |
| Pruebas | ~1,800 líneas de SQL (`rls`, `funciones`, `rieles`, `mensajes`, `colocacion`, `modelo`) | |
| Acoplamiento en la app | 73 archivos importan Supabase | |

## 2. Qué se pierde o hay que reconstruir en Mongo

1. **RLS no existe.** Cada consulta debe filtrar por propietario en código. Un olvido es una fuga de datos. Mitigación: una capa única de acceso (`repo.*`) que recibe el actor y aplica el filtro; ninguna consulta directa desde páginas.
2. **Funciones SQL → servicio de dominio en TypeScript**, con transacciones multi-documento de Atlas (requiere replica set; Atlas lo trae). Cada función de dinero se reescribe y se vuelve a probar. Las restricciones (`check`, FK, únicos) pasan a validación Zod + índices únicos + validadores `$jsonSchema`.
3. **Integridad referencial y triggers** (`sync_estado_unidad`, espejo de comisión, `action_log` append-only) pasan a código; el append-only se logra con un rol de BD que solo puede insertar en esa colección.
4. **El rol `agent` de n8n** ya no puede ser "solo EXECUTE de funciones". Opciones: endpoints HTTP en la app con llave propia y lista blanca (recomendado, y n8n no toca la BD), o un usuario Atlas de solo lectura sobre vistas. Con la primera, n8n sigue sin necesitar credenciales de BD.
5. **Auth**: reemplazar por Auth.js (credenciales + sesión) o conservar Supabase solo para Auth. Los hashes de contraseña de Supabase (bcrypt) son importables, así que los usuarios no tendrían que restablecer.
6. **Storage**: bucket privado compatible S3 (Cloudflare R2 o S3) con URLs firmadas; migrar los objetos y mantener las rutas.
7. **Reportes tipo vista** (`v_pagos_liquidables`, `portal_contratos`) pasan a pipelines de agregación o a consultas en el servicio.
8. **Dinero**: en Mongo se guarda como `Decimal128` o centavos enteros (recomendado: centavos enteros, ya que `domain/` trabaja así).

## 3. Modelo de documentos propuesto

Regla: referenciar por `_id` lo que se consulta por separado; incrustar solo lo que nace y muere con el padre.

- `propietarios` (con `modeloComision{tipo,valor,tope}`, `comisionColocacion`)
- `propiedades` → `unidades` (referencia `propiedadId`, `propietarioId` desnormalizado para filtrar rápido)
- `contratos` (con `garantia{tiene,proveedor,poliza,vigencia}` incrustada, `inquilinoId`, `unidadId`)
- `inquilinos`, `applicants` (documentos adjuntos incrustados como lista de claves de archivo)
- `cargos`, `pagos`, `pagosPendientes`, `gastos`, `incidencias` (colecciones propias, con `contratoId`/`unidadId`/`propietarioId`)
- `liquidaciones` (renglones incrustados; foto del modelo de comisión incrustada)
- `mensajesSalientes`, `accionesLog` (solo inserción), `configuracion`, `usuarios`
- Índices únicos donde hoy hay restricciones únicas (p. ej. un cargo por contrato y periodo; CLABE por contrato).

## 4. Opciones de estrategia

| Opción | Riesgo | Costo | Comentario |
|---|---|---|---|
| A. Reescritura completa | Alto: dinero, RLS y Auth cambian a la vez | Muy alto | Se pierden las ~1,800 líneas de pruebas SQL |
| **B. Diseño + piloto (elegida)** | Bajo | Medio | Demuestra el patrón con una entidad antes de decidir |
| C. Mongo solo para algo puntual | Mínimo | Bajo | No migra, pero usa los créditos |

## 5. Piloto propuesto (alcance de la siguiente entrega)

Tras aprobar este documento, el piloto sería **solo lectura y reversible**:

1. Capa `src/lib/db/` con interfaz `Repositorio` y dos implementaciones: `supabase` (actual) y `mongo`, elegida por `DB_PROVIDER`. Mock/dry-run sin credenciales reales, como en las otras integraciones.
2. Entidad piloto: **`configuracion` + `propietarios`** (la más pequeña con modelo de comisión y filtro por actor), con script de exportación Postgres → Mongo idempotente y verificación por conteos/hashes.
3. Pruebas: el mismo conjunto de casos (aislamiento por propietario, comisión de los tres modelos) corriendo contra ambas implementaciones.
4. Informe con esfuerzo medido para decidir si se migra el resto (liquidaciones y pagos serían lo último).

## 6. Lo que necesito que decidas / configures

1. **Aprobar este diseño** y la opción B.
2. **Auth**: ¿Auth.js propio, o conservar Supabase solo para Auth y Storage?
3. **Archivos**: ¿R2/S3 o conservar Supabase Storage?
4. **n8n**: ¿endpoints HTTP con llave de la app (recomendado) o usuario Atlas restringido?
5. Crear el clúster en Atlas y pasarme **solo la cadena de conexión como variable de entorno** (`MONGODB_URI`) en Railway, nunca en el chat ni en git.

## 7. Estado del piloto (entregado)

Decisiones aprobadas: **Auth.js** para login y **Cloudflare R2** para archivos; n8n y datos según §5. Nada del flujo actual cambió: sin `DB_PROVIDER` todo sigue en Supabase.

| Pieza | Dónde | Notas |
|---|---|---|
| Contrato y repositorios (`propietarios`, `configuracion`) | `src/lib/db/` | `supabase.ts` (RLS) y `mongo.ts` (filtro de alcance en código, reemplaza a RLS). Fábrica por `DB_PROVIDER` |
| Documentos Mongo | `src/lib/db/transformar.ts` | ids originales conservados; dinero en centavos enteros; modelo de comisión como subdocumento |
| Exportación Postgres → Mongo | `scripts/migracion/exportar-a-mongo.mjs` | solo lectura en Supabase, upsert idempotente, `--dry-run`, verificación por conteo y huella |
| Almacén de archivos | `src/lib/storage/` | interfaz + R2 (URLs firmadas ≤ 15 min, validación de claves) + memoria para pruebas |
| Login | `src/lib/auth-pilot/` | verificación bcrypt (acepta hashes `$2a` de Supabase) y config Auth.js v5 con JWT; **no montado** |
| Pruebas | `*.test.ts` en cada carpeta | mismo contrato corre contra ambas implementaciones; aislamiento por propietario; firma R2 sin red |

Pendiente para activar Auth.js (no hecho a propósito): migrar los hashes de `auth.users.encrypted_password`. No se exponen por la API de Supabase; requieren una conexión SQL directa (cadena de conexión, solo en tu máquina) o que cada usuario restablezca su contraseña. Además montar `src/auth.ts`, la ruta `/api/auth/[...nextauth]` y adaptar el middleware, y la migración de los objetos de Storage a R2.

Variables nuevas (todas opcionales mientras sigas en Supabase): `DB_PROVIDER`, `MONGODB_URI`, `MONGODB_DB`, `AUTH_SECRET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.

## 8. Clúster «contratos» (propiedades · unidades · inquilinos · contratos)

Entregado la capa de datos completa del clúster, **sin cambiar ninguna pantalla**.

- `src/lib/db/cluster-*.ts`: contrato común, versión Supabase (RLS + triggers) y versión Mongo, con ambas devolviendo los mismos códigos de error (`ErrorNegocio`).
- Documentos con `propietarioId` desnormalizado (unidad → propiedad → propietario): ese campo reemplaza a las políticas RLS de cuatro tablas. Dinero en centavos; garantía y CLABE como subdocumentos.
- Reglas que antes vivían en triggers/constraints, ahora en código **y** respaldadas por índices únicos parciales (`INDICES_CONTRATOS`): un solo contrato activo por unidad; la unidad pasa a `rentada`/`vacia` según el contrato activo (no toca `mantenimiento`); la CLABE solo cambia con `asignarClabe` (única, 18 dígitos); no se elimina un contrato con cargos/pagos; validaciones equivalentes a los `check`; solo admin escribe.
- `scripts/migracion/exportar-a-mongo.mjs` ahora copia también las cuatro colecciones, crea los índices, aborta si hay unidades/contratos sin propietario y verifica por huella.

### Por qué todavía no se cambió ninguna pantalla (decisión importante)
Cargos, pagos, liquidaciones y las funciones SQL de dinero (`generate_charges`, `register_payment`, `generate_settlement`, rieles, aprobaciones) **leen contratos dentro de Postgres**, con llaves foráneas. Si `contratos` pasara a Mongo ahora, esas funciones y FKs se romperían. Por eso el clúster está listo y probado, pero el cambio de pantallas (contratos, unidades, inquilinos, propiedades) debe hacerse **junto con** cargos → pagos → liquidaciones, como un solo corte.

### Limitaciones conocidas a resolver antes del corte
1. Las escrituras de varios documentos (contrato + estado de unidad) no usan aún transacciones de Atlas; la sincronización es idempotente y reintentable. Con el driver real hay que pasarles `session`.
2. `tieneDependientes` es un puerto: hoy debe consultar cargos/pagos en Postgres; cuando migren, pasa a Mongo.
3. Probado con colecciones en memoria; falta correr la exportación contra un Atlas real.

### Orden propuesto del resto
cargos → pagos y `eventos_pago` → gastos → liquidaciones (comisión, aprobaciones) → incidencias, applicants, mensajes y `action_log` → corte único (pantallas, Auth.js, R2, n8n por HTTP).

## 9. Cargos

Capa de datos entregada (sin cambiar pantallas, por la misma razón del §8): `src/lib/db/cargos-*.ts`.

- **Reglas portadas de SQL** y cubiertas por pruebas: `generate_charges` (solo contratos activos; vence = periodo + día de pago − 1; se omite si cae fuera de la vigencia; sin prorrateo; idempotente; no permite meses futuros ni periodos que no sean día 1), `update_charge` (monto > 0, no menor a lo ya pagado, recalcula estado), `delete_charge` (no con pagos; limpia marcas de recordatorio) y el cron `actualizar_estados_cargos`.
- **Estado del cargo**: `src/domain/estado-cargo.ts` es el espejo exacto de `calcular_estado_cargo` (pagado > vencido tras días de gracia > parcial > pendiente), con pruebas.
- **Documento `cargos`**: `contratoId`, `unidadId` y `propietarioId` desnormalizados (alcance por propietario sin RLS), monto en centavos, índice único `(contratoId, periodo)` que hace la generación idempotente aun con ejecuciones paralelas (error 11000 = «ya existía»).
- **Bitácora**: cada operación escribe sus entradas (`charge_created`, `charges_generated`, `charge_updated`, `charge_deleted`, `charge_states_updated`) con los mismos minutos por defecto que `action_minutes`, mediante un puerto que apuntará a la colección `accionesLog` (solo inserción).
- **Puertos hacia pagos**: el saldo y «¿tiene pagos?» salen de `pagadoPorCargo`; hoy lo respondería Postgres, y cuando migren pagos pasa a Mongo. Es el único acoplamiento: el siguiente paso (pagos) lo cierra.
- La exportación ya incluye `cargos` (con índices y verificación por huella; aborta si un cargo no resuelve su propietario).
- Pendiente (otras etapas): `recordatorios_log` / `register_reminder_sent` y las vistas de cobranza; la transacción real de Atlas para operaciones que escriban cargo + bitácora.

## 10. Pagos, comprobantes, conciliación y webhook

Capa de datos entregada (sin cambiar pantallas): `src/lib/db/pagos-*.ts` y `transaccion-mongo.ts`. Cierra el acoplamiento de cargos: `pagadoPorCargoMongo` reemplaza al puerto.

**Reglas portadas** (todas con pruebas): `register_payment`, `delete_payment`, `mark_charge_paid`, `receive_payment_webhook`, `submit_payment_proof`, `confirm_payment_proof`, `reject_payment_proof`, `assign_pending_payment`, `discard_pending_payment`, y los triggers que las acompañan:
- un pago no excede el saldo del cargo; la fecha no puede ser futura; el estado del cargo se recalcula en cada alta/baja de pago (orden pagado > vencido > parcial > pendiente);
- un pago de una liquidación pagada está **congelado** (no se elimina);
- webhook: idempotente por referencia (el `_id` del evento es la referencia), concilia por CLABE de un contrato **activo**, aplica **FIFO** (vence, periodo) y deja el sobrante como pendiente `excedente`; sin contrato → `sin_match`;
- confirmar, rechazar, asignar y descartar solo los decide una **persona** (`Ejecutor.tipo === "usuario"`); un agente o el webhook reciben `solo_humano`;
- `pagos_pendientes` solo lo lee un admin (como su política RLS).

**Atomicidad (lo más delicado):** en Postgres cada función es una transacción con `for update` sobre el cargo. En Mongo cada operación corre en `enTransaccion`: una transacción de Atlas (`withTransaction`, snapshot + `majority`) en la que **todas** las colecciones (pagos, pendientes, eventos, cargos, bitácora) comparten la sesión, y que reintenta los errores transitorios. Para que dos pagos concurrentes sobre el mismo cargo choquen (equivalente al `for update`), cada cambio reescribe el cargo con `version + 1`. Si algo falla a medias (por ejemplo, la bitácora), no queda ningún cambio: está probado con un doble transaccional.
- Un detalle de Mongo: un error de clave duplicada **aborta** la transacción, por eso el webhook primero consulta el evento y, si aun así pierde una carrera de inserción (11000), reintenta toda la operación una vez y devuelve el resultado ya guardado.

**Exportación:** ahora copia `pagos`, `pagosPendientes` y `eventosPago` (con `_id` = referencia, para conservar la idempotencia histórica), crea los índices (único parcial de referencia webhook, alcance, estado) y aborta si algún pago no resuelve su cargo/propietario.

**Pendiente antes del corte:**
1. Probar `enTransaccionMongo` y los reintentos contra un **Atlas real** (replica set): hoy se prueba con dobles.
2. La estampa `liquidacionId` en pagos la hará la etapa de **liquidaciones** (hoy solo se respeta si ya existe).
3. Aprobaciones de gasto, recordatorios y mensajes siguen en sus etapas.

## 11. Gastos, aprobación del propietario y liquidaciones

Capa de datos entregada (sin cambiar pantallas): `src/lib/db/liquidacion-*.ts`, `agente.ts` y `transaccion-mongo.ts` (`enTransaccionLiqMongo`).

**Reglas portadas** (29 pruebas, además de paridad de lectura y de argumentos RPC con la versión Supabase): `register_expense`, `update_expense`, `delete_expense`, `request_expense_approval`, `get_expense_approval`, `decide_expense_approval`, `generate_settlement`, `delete_settlement_draft` y `marcar_liquidacion_pagada`.
- **Umbral de aprobación**: un gasto cobrable mayor a `configuracion.umbralAprobacionGastoCentavos` (2,000 MXN por defecto) queda `pendiente_aprobacion_propietario` y no entra a la liquidación (se informa aparte). Editarlo conserva la aprobación solo si el monto no cambió; si cambió, vuelve a pendiente e invalida el enlace vigente.
- **Enlace del propietario** (sin sesión): token de 256 bits, en la base solo su SHA-256; un solo enlace válido por gasto, vigencia 1–30 días, un solo uso. Aprobar/rechazar deja `owner:<propietarioId>` en el gasto y en la bitácora (`aprobadoPor`); rechazar deja de cobrarle el gasto.
- **Generar liquidación**: periodo día 1 y no futuro; modelo comercial del propietario con foto (`comisionTipo/Valor/Tope/Pct`) en el documento; saldo anterior = neto negativo de la liquidación previa; `sin_movimientos` si es nueva y todo es cero; no recalcula periodos pagados; exige cerrar antes el borrador anterior.
- **Marcar pagada** (atómico): el monto debe igualar el neto, la referencia es obligatoria si hay transferencia, y la liquidación debe estar vigente (`desactualizada` si cambió algo). Estampa `liquidacionId` en los pagos y gastos incluidos: **con esto se cierra el ciclo del «congelado»** de pagos (§10 pendiente 2).

**Exportación:** ahora copia `gastos` (con `propietarioId` desnormalizado), `aprobacionesGasto` (conserva `tokenHash`, así los enlaces ya enviados siguen valiendo), `liquidaciones` y el umbral de configuración; crea los índices (`token` único, `propietario+periodo` único, alcance) y aborta si un gasto no resuelve su propietario.

**Responsabilidades que pasan a la capa HTTP en el corte:**
- Las funciones SQL negaban a un agente ciertas acciones con `contexto_actor(..., false)`. Los repositorios Mongo asumen que **quien llama ya fue autorizado**, salvo las reglas «solo humano». La lista permitida del rol `agent` (`create_incident, generate_settlement, list_overdue_charges, normalizar_telefono_wa, queue_message`) vive ahora en `src/lib/db/agente.ts`; una prueba la compara contra los `GRANT` de las migraciones para que no diverja. El endpoint que atienda a n8n debe consultarla (`agentePuede`) antes de invocar un repositorio.

**Pendiente:** probar `enTransaccionLiqMongo` contra un Atlas real; incidencias, applicants, mensajes/cola, `action_log` y recordatorios; y el corte único.

## 12. Incidencias, colocación de inquilinos y cola de mensajes

Capa de datos entregada (sin cambiar pantallas): `src/lib/db/{incidencias,colocacion,mensajes}-{tipos,mongo,supabase}.ts`, `src/domain/evaluacion-aplicante.ts`, `operaciones-transformar.ts` y los adaptadores de transacción (`enTransaccionIncMongo`, `enTransaccionColocacionMongo`, `enTransaccionMsgMongo`). 36 pruebas nuevas (283 → 286 en total con las de exportación), con paridad de lectura y de argumentos RPC contra Supabase.

**Incidencias.** Portan `create_incident`, `update_incident`, `delete_incident` y el trigger `trg_incidencia_resuelta` (`resueltaEn` se fija al resolver/cerrar, conserva la fecha original y se limpia al reabrir). `propietarioId` se desnormaliza desde la unidad (el propietario ve las de sus unidades, sin RLS). Es la única escritura de esta área que puede hacer un agente.

**Colocación.** Portan las diez funciones de la migración 17. La evaluación (`calcularEvaluacion`) es un espejo exacto de `calcular_evaluacion`, con las cuatro reglas configurables que ahora viven en `configuracion.colocacion` (valores por defecto 3×, buró, 2 referencias, 6 meses). Reglas clave:
- **Toda escritura es solo de personas** (`solo_humano` para agentes/sistema); la decisión de aprobar o rechazar nunca es automática, queda el checklist del momento (`evaluacionAlDecidir`) y la bitácora con `aprobadoPor`.
- Solo se capturan los campos permitidos (cualquier otro, p. ej. edad o estado civil, se rechaza) y una prueba vigila que el documento no los tenga.
- Aprobar sin cumplir todas las reglas exige justificación; rechazar exige motivo; tras la decisión los datos ya no cambian.
- Convertir a contrato crea el **inquilino con su perfil de evaluación** y el contrato en **borrador** dentro de una transacción; un índice único parcial garantiza un solo aplicante «en contrato» por unidad.
- Solo un administrador ve aplicantes (datos personales de terceros). Los documentos siguen en el almacenamiento privado bajo `aplicantes/{id}/…` (R2 tras el corte).

**Mensajes (cola de WhatsApp).** Portan `queue_message`, `approve_messages`, `discard_message`, `retry_message`, `mark_message_sent_manually`, `begin_message_send`, `mark_message_sent` y `mark_message_failed`.
- **Un agente solo crea borradores**; aprobar, descartar, reintentar y marcar envío manual son de personas. `comenzarEnvio` solo reserva mensajes **aprobados**, evita el doble envío (reserva de 10 minutos con conflicto de escritura transaccional) y los cambios de estado son atómicos con su bitácora.
- `encolar` es idempotente por `dedupeKey` (índice único parcial); si dos inserciones compiten, una clave duplicada aborta la transacción y se reintenta una vez devolviendo el borrador existente.
- El teléfono se normaliza al formato wa.me con la misma regla de `domain/recordatorios`.

**Exportación:** ahora copia `incidencias` (con `propietarioId`), `mensajes`, `aplicantes`, el perfil de evaluación de `inquilinos` y las reglas de colocación de `configuracion`; crea sus índices y aborta si una incidencia no resuelve su propietario.

**Responsabilidades que pasan a la capa HTTP en el corte:** `create_incident` y `queue_message` son las únicas operaciones de estas áreas en la lista permitida de n8n (`agente.ts`); el endpoint debe rechazar cualquier otra. Las operaciones `comenzarEnvio`/`marcarEnviado`/`marcarFallido` solo las invoca el servidor de la app.

**Pendiente:** probar las tres transacciones contra un Atlas real; `action_log` (colección `accionesLog` solo inserción, índices y vistas de minutos ahorrados), recordatorios (`recordatorios_log`), y el corte único.

## 13. Bitácora de acciones y recordatorios

Capa de datos entregada (sin cambiar pantallas): `src/lib/db/bitacora-*.ts`, `recordatorios-*.ts`, `bitacora-indices.ts`; `enTransaccionRecMongo`.

**Bitácora (`action_log` → colección `accionesLog`).**
- **Solo inserción.** Cada operación escribe sus entradas dentro de su propia transacción (ya lo hacían cargos, pagos, gastos, liquidaciones, incidencias, colocación y mensajes). `RepoBitacora` solo **lee** (`listar` con filtros por unidad, contrato, tipo y rango, límite 1–500; `resumenMinutos` por tipo y por humano/agente) y solo para administradores; el propietario no ve nada.
- Postgres lo garantiza con triggers de inmutabilidad. En Mongo se garantiza **por permisos**: el usuario de base de datos de la app debe tener un rol personalizado con **solo `insert` y `find`** sobre `accionesLog` (sin `update`/`remove`), más un **validador de esquema** que el script de exportación aplica al crear la colección (`VALIDADOR_BITACORA`). Un usuario aparte, usado solo para migrar, es el único con permiso de escribir más.
- `MINUTOS_POR_ACCION` (`bitacora-tipos.ts`) unifica en un solo lugar los minutos por tipo de acción; una prueba lo compara contra todos los `insert into action_minutes` de las migraciones (hoy 45 tipos) para que no se desvíe.
- Postgres distingue solo humano/agente; en Mongo `actorTipo` conserva `usuario | agente | cron | webhook`. Al exportar, `human` pasa a `usuario`, un actor `system:*` a `cron` y el resto a `agente`.
- **Exportación**: lee `action_log` por páginas, aplica el validador, y escribe con `$setOnInsert` (inserta lo que falte, nunca reemplaza ni borra), verificando por huella.

**Recordatorios (`recordatorios_log` → colección `recordatoriosLog`).** Portan `register_reminder_sent` y `undo_reminder_sent`: una marca por (cargo, tipo, día) —el `_id` es `cargoId:tipo:fecha`, que reemplaza a la restricción única—; solo la primera del día suma al contador del cargo (que se reescribe con `version + 1` para que dos marcas simultáneas choquen), deshacer solo quita la de hoy y nunca baja de cero, y cada cambio deja su entrada en la bitácora en la misma transacción. Una carrera entre dos marcas simultáneas aborta con clave duplicada y se reintenta una vez. `borrarDeCargo` es la implementación del puerto `borrarRecordatorios` de cargos (se invoca dentro de la transacción de `delete_charge`). Solo la lee un administrador.

**Hallazgo corregido en esta etapa:** `asignarClabe` de Mongo no coincidía con `assign_clabe`: no validaba el dígito verificador, no exigía contrato en borrador/activo, no era idempotente, permitía reasignar y no registraba `clabe_assigned`. Ya se comporta igual que la función SQL (con un puerto opcional de bitácora) y su prueba se actualizó.

**Otros cambios menores:** `find` de las colecciones acepta `sort` y `limit` (la bitácora ordena y limita en la base, no en memoria).

**Pendiente (antes del corte):** probar las transacciones y el rol de solo inserción contra un Atlas real; el resumen de minutos usa `find` y pasará a `aggregate` si el volumen lo pide.
