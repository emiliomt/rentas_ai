# Anzu Rentas

Administración de propiedades en renta (México): cobramos al inquilino, administramos la unidad y liquidamos al
propietario cada mes. Comisión = % de la renta cobrada (por propietario; por defecto 5 %).

> Estado: **paso 1 de 7** — esquema, RLS y seed. (El README se completa en el paso 7.)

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
