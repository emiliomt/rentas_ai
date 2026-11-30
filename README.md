# Anzu Rentas

Administración de propiedades en renta (México): cobramos al inquilino, administramos la unidad y liquidamos al
propietario cada mes. Comisión = % de la renta cobrada (por propietario; por defecto 5 %).

> Estado: **paso 2 de 7** — auth y roles. (El README se completa en el paso 7.)

## Base de datos

```
supabase/
  migrations/
    20260101000001_schema.sql    tablas, enums, triggers (estado de cargos, congelamiento de liquidaciones)
    20260101000002_rls.sql       helpers de rol, políticas RLS, vista portal_contratos, privilegios
    20260101000003_storage.sql   buckets privados + políticas de Storage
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

### Prueba de humo del login (sin Supabase real)
`scripts/smoke/` levanta un Supabase falso mínimo (Auth + PostgREST) y maneja la app con Playwright en vista móvil y escritorio.
Requiere Playwright disponible. Tres terminales (o en segundo plano):
```bash
node scripts/smoke/mock-supabase.mjs
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npm run build && \
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npx next start -p 3111
node scripts/smoke/e2e.cjs /tmp      # el argumento es la carpeta de capturas
```
No sustituye probar contra Supabase real.
