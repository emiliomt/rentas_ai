-- =============================================================================
-- Anzu Rentas · TODAS las migraciones en un solo archivo (generado; no editar a mano).
-- Pégalo completo en Supabase → SQL Editor y ejecútalo UNA sola vez en un proyecto vacío.
-- Cada migración va en SU PROPIA transacción: si una falla, las anteriores ya quedaron aplicadas y esa no se aplica.
-- Corrige el error y ejecuta desde la migración que falló (copia de ese punto en adelante), NO el archivo completo.
-- NO incluye datos de demostración (seed): en producción no se debe ejecutar.
-- Regenerar: node scripts/generar-sql.mjs
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20260101000001_schema.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 1 · Esquema base
-- Convenciones: dinero numeric(12,2) en MXN · fechas `date` · eventos timestamptz
-- "Hoy" siempre se evalúa en America/Monterrey (ver public.hoy_mx()).
-- =============================================================================

-- ---------- Tipos ----------
create type public.rol_usuario        as enum ('admin', 'propietario');
create type public.estado_unidad      as enum ('rentada', 'vacia', 'mantenimiento');
create type public.estado_contrato    as enum ('borrador', 'activo', 'terminado', 'cancelado');
create type public.estado_cargo       as enum ('pendiente', 'pagado', 'parcial', 'vencido');
create type public.metodo_pago        as enum ('transferencia', 'efectivo', 'deposito');
create type public.categoria_gasto    as enum ('mantenimiento', 'predial', 'agua', 'luz', 'legal', 'otro');
create type public.prioridad          as enum ('baja', 'media', 'alta', 'urgente');
create type public.estado_incidencia  as enum ('abierta', 'en_proceso', 'resuelta', 'cerrada');
create type public.estado_liquidacion as enum ('borrador', 'pagada');
create type public.tipo_recordatorio  as enum ('aviso_previo', 'vence_hoy', 'atrasado');

-- ---------- Utilidades ----------
create function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create function public.hoy_mx() returns date
language sql stable as $$
  select (now() at time zone 'America/Monterrey')::date
$$;

-- ---------- Configuración global (fila única) ----------
create table public.configuracion (
  id                    smallint primary key default 1 check (id = 1),
  comision_default_pct  numeric(5,2) not null default 5.00 check (comision_default_pct between 0 and 100),
  dias_gracia           smallint     not null default 3    check (dias_gracia between 0 and 60),
  dias_aviso_previo     smallint     not null default 3    check (dias_aviso_previo between 0 and 30),
  updated_at            timestamptz  not null default now()
);
insert into public.configuracion default values;

-- ---------- Catálogos de negocio ----------
create table public.propietarios (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null check (length(btrim(nombre)) > 0),
  email         text not null check (email = lower(email)),
  telefono      text,
  rfc           text check (rfc is null or rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  clabe         text check (clabe is null or clabe ~ '^[0-9]{18}$'),   -- dígito verificador: se valida en zod
  comision_pct  numeric(5,2) not null default 5.00 check (comision_pct between 0 and 100),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Usuario de la app (1:1 con auth.users). Se crea desde el servidor (service role), nunca desde el cliente.
create table public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  rol            public.rol_usuario not null,
  propietario_id uuid references public.propietarios (id),
  nombre         text not null,
  created_at     timestamptz not null default now(),
  constraint profiles_rol_vs_propietario check (
    (rol = 'admin' and propietario_id is null) or (rol = 'propietario' and propietario_id is not null)
  )
);
create unique index profiles_propietario_uniq on public.profiles (propietario_id) where propietario_id is not null;

create table public.propiedades (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null,
  direccion      text not null,
  ciudad         text not null,
  propietario_id uuid not null references public.propietarios (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index propiedades_propietario_idx on public.propiedades (propietario_id);

create table public.unidades (
  id            uuid primary key default gen_random_uuid(),
  propiedad_id  uuid not null references public.propiedades (id),
  identificador text not null,
  estado        public.estado_unidad not null default 'vacia',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (propiedad_id, identificador)
);

create table public.inquilinos (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null,
  telefono      text,
  email         text check (email is null or email = lower(email)),
  aval_texto    text,
  aval_archivo  text,                 -- path en bucket 'inquilinos'
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.contratos (
  id                  uuid primary key default gen_random_uuid(),
  unidad_id           uuid not null references public.unidades (id),
  inquilino_id        uuid not null references public.inquilinos (id),
  renta_mensual       numeric(12,2) not null check (renta_mensual > 0),
  deposito            numeric(12,2) not null default 0 check (deposito >= 0),
  dia_pago            smallint not null check (dia_pago between 1 and 28),
  fecha_inicio        date not null,
  fecha_fin           date not null,
  archivo_pdf         text,           -- path en bucket 'contratos'
  estado              public.estado_contrato not null default 'borrador',
  -- Garantía de pago: solo almacenamiento, sin lógica de negocio todavía.
  garantia_pago       boolean not null default false,
  garantia_pct        numeric(5,2)  check (garantia_pct is null or garantia_pct between 0 and 100),
  garantia_tope_meses smallint      check (garantia_tope_meses is null or garantia_tope_meses > 0),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (fecha_fin > fecha_inicio)
);
-- Una unidad solo puede tener un contrato activo a la vez.
create unique index contratos_unidad_activo_uniq on public.contratos (unidad_id) where estado = 'activo';
create index contratos_estado_fin_idx on public.contratos (estado, fecha_fin);
create index contratos_inquilino_idx  on public.contratos (inquilino_id);

-- ---------- Liquidaciones (antes que pagos/gastos, que las referencian) ----------
create table public.liquidaciones (
  id              uuid primary key default gen_random_uuid(),
  propietario_id  uuid not null references public.propietarios (id),
  periodo         date not null check (extract(day from periodo) = 1),
  rentas_cobradas numeric(12,2) not null default 0 check (rentas_cobradas >= 0),
  comision_pct    numeric(5,2)  not null check (comision_pct between 0 and 100),  -- snapshot al calcular
  comision        numeric(12,2) not null default 0 check (comision >= 0),
  gastos          numeric(12,2) not null default 0 check (gastos >= 0),
  saldo_anterior  numeric(12,2) not null default 0,   -- arrastre de netos negativos
  neto            numeric(12,2) not null,
  estado          public.estado_liquidacion not null default 'borrador',
  fecha_pago      date,
  pagada_por      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (propietario_id, periodo),
  check (neto = rentas_cobradas - comision - gastos + saldo_anterior),
  check ((estado = 'pagada') = (fecha_pago is not null))
);

-- ---------- Cobranza ----------
create table public.cargos (
  id          uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos (id),
  periodo     date not null check (extract(day from periodo) = 1),
  monto       numeric(12,2) not null check (monto > 0),
  vence       date not null,
  estado      public.estado_cargo not null default 'pendiente',
  created_at  timestamptz not null default now(),
  unique (contrato_id, periodo)            -- hace idempotente la generación mensual
);
create index cargos_estado_vence_idx on public.cargos (estado, vence);
create index cargos_periodo_idx      on public.cargos (periodo);

create table public.pagos (
  id              uuid primary key default gen_random_uuid(),
  cargo_id        uuid not null references public.cargos (id),
  monto           numeric(12,2) not null check (monto > 0),
  fecha           date not null,
  metodo          public.metodo_pago not null,
  comprobante_path text,                   -- bucket 'comprobantes': {unidad_id}/pagos/...
  registrado_por  uuid references public.profiles (id) on delete set null default auth.uid(),
  liquidacion_id  uuid references public.liquidaciones (id),   -- se estampa al marcar pagada
  created_at      timestamptz not null default now()
);
create index pagos_cargo_idx       on public.pagos (cargo_id);
create index pagos_fecha_idx       on public.pagos (fecha);
create index pagos_liquidacion_idx on public.pagos (liquidacion_id);

create table public.gastos (
  id                   uuid primary key default gen_random_uuid(),
  unidad_id            uuid not null references public.unidades (id),
  concepto             text not null,
  categoria            public.categoria_gasto not null,
  monto                numeric(12,2) not null check (monto > 0),
  fecha                date not null,
  proveedor            text,
  comprobante_path     text,               -- bucket 'comprobantes': {unidad_id}/gastos/...
  cobrar_a_propietario boolean not null default true,
  registrado_por       uuid references public.profiles (id) on delete set null default auth.uid(),
  liquidacion_id       uuid references public.liquidaciones (id),
  created_at           timestamptz not null default now()
);
create index gastos_unidad_fecha_idx on public.gastos (unidad_id, fecha);
create index gastos_liquidacion_idx  on public.gastos (liquidacion_id);

create table public.incidencias (
  id          uuid primary key default gen_random_uuid(),
  unidad_id   uuid not null references public.unidades (id),
  descripcion text not null,
  prioridad   public.prioridad not null default 'media',
  estado      public.estado_incidencia not null default 'abierta',
  fotos       text[] not null default '{}',   -- paths en bucket 'incidencias': {unidad_id}/...
  fecha       date not null default public.hoy_mx(),
  resuelta_en date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index incidencias_unidad_estado_idx on public.incidencias (unidad_id, estado);

-- Marca de "ya envié este recordatorio" (el mensaje se envía a mano; no hay envío automático).
create table public.recordatorios_log (
  id                 uuid primary key default gen_random_uuid(),
  cargo_id           uuid not null references public.cargos (id),
  tipo               public.tipo_recordatorio not null,
  fecha              date not null default public.hoy_mx(),
  marcado_enviado_en timestamptz,
  por                uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (cargo_id, tipo, fecha)
);

-- ---------- updated_at ----------
create trigger trg_updated_at before update on public.configuracion for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.propietarios  for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.propiedades   for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.unidades      for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.inquilinos    for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.contratos     for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.incidencias   for each row execute function public.set_updated_at();
create trigger trg_updated_at before update on public.liquidaciones for each row execute function public.set_updated_at();

-- ---------- Estado de cargos (única fuente de verdad) ----------
-- pagado  : Σ pagos >= monto
-- vencido : hoy > vence + días de gracia (aplica también a cargos con pago parcial)
-- parcial : hay pagos pero no cubren el monto
-- pendiente: sin pagos y dentro de plazo
create function public.calcular_estado_cargo(
  p_monto numeric, p_pagado numeric, p_vence date, p_gracia integer, p_hoy date
) returns public.estado_cargo
language sql immutable as $$
  select case
    when p_pagado >= p_monto            then 'pagado'::public.estado_cargo
    when p_hoy > p_vence + p_gracia     then 'vencido'::public.estado_cargo
    when p_pagado > 0                   then 'parcial'::public.estado_cargo
    else 'pendiente'::public.estado_cargo
  end
$$;

create function public.recalcular_estado_cargo(p_cargo uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_gracia integer;
begin
  select dias_gracia into v_gracia from public.configuracion where id = 1;
  update public.cargos c
     set estado = public.calcular_estado_cargo(
           c.monto,
           coalesce((select sum(p.monto) from public.pagos p where p.cargo_id = c.id), 0),
           c.vence, v_gracia, public.hoy_mx())
   where c.id = p_cargo;
end $$;

-- Cron diario: recalcula todos los cargos no pagados. Devuelve cuántos cambiaron.
create function public.actualizar_estados_cargos() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_gracia integer; v_n integer;
begin
  select dias_gracia into v_gracia from public.configuracion where id = 1;
  with calc as (
    select c.id,
           public.calcular_estado_cargo(c.monto, coalesce(sum(p.monto), 0), c.vence, v_gracia, public.hoy_mx()) as nuevo
      from public.cargos c
      left join public.pagos p on p.cargo_id = c.id
     where c.estado <> 'pagado'
     group by c.id
  )
  update public.cargos c set estado = calc.nuevo
    from calc
   where c.id = calc.id and c.estado <> calc.nuevo;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.trg_cargos_estado() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_gracia integer;
begin
  select dias_gracia into v_gracia from public.configuracion where id = 1;
  new.estado := public.calcular_estado_cargo(
    new.monto,
    case when tg_op = 'INSERT' then 0
         else coalesce((select sum(p.monto) from public.pagos p where p.cargo_id = new.id), 0) end,
    new.vence, v_gracia, public.hoy_mx());
  return new;
end $$;
create trigger trg_cargos_estado before insert or update of monto, vence on public.cargos
  for each row execute function public.trg_cargos_estado();

create function public.trg_pagos_recalcular() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.recalcular_estado_cargo(old.cargo_id); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform public.recalcular_estado_cargo(new.cargo_id); end if;
  return null;
end $$;
create trigger trg_pagos_recalcular after insert or update or delete on public.pagos
  for each row execute function public.trg_pagos_recalcular();

-- ---------- Congelamiento por liquidación pagada ----------
-- Pagos y gastos con liquidacion_id no se pueden editar ni borrar (sí se puede estampar el id por primera vez).
create function public.bloquear_si_liquidado() returns trigger
language plpgsql as $$
begin
  if old.liquidacion_id is not null then
    raise exception 'El registro pertenece a una liquidación pagada y no se puede modificar ni eliminar'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger trg_congelar before update or delete on public.pagos  for each row execute function public.bloquear_si_liquidado();
create trigger trg_congelar before update or delete on public.gastos for each row execute function public.bloquear_si_liquidado();

create function public.bloquear_liquidacion_pagada() returns trigger
language plpgsql as $$
begin
  if old.estado = 'pagada' then
    raise exception 'Una liquidación pagada no se puede modificar ni eliminar'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger trg_congelar before update or delete on public.liquidaciones
  for each row execute function public.bloquear_liquidacion_pagada();

commit;

-- ---------------------------------------------------------------------------
-- 20260101000002_rls.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 2 · RLS por rol
--   admin       : lectura/escritura total
--   propietario : solo lectura de lo suyo (propiedades → unidades → contratos → cargos → pagos, gastos, incidencias)
--   anon        : sin acceso a nada
-- service_role (crons, seed, creación de usuarios) salta RLS por diseño de Supabase.
-- =============================================================================

-- ---------- Helpers (security definer: leen profiles sin disparar RLS → sin recursión) ----------
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and rol = 'admin')
$$;

create function public.mi_propietario_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select propietario_id from public.profiles where id = auth.uid() and rol = 'propietario'
$$;

create function public.unidad_es_mia(p_unidad uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.unidades u
      join public.propiedades p on p.id = u.propiedad_id
     where u.id = p_unidad and p.propietario_id = public.mi_propietario_id()
  )
$$;

create function public.contrato_es_mio(p_contrato uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.contratos c
     where c.id = p_contrato and public.unidad_es_mia(c.unidad_id)
  )
$$;

create function public.cargo_es_mio(p_cargo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cargos ca
     where ca.id = p_cargo and public.contrato_es_mio(ca.contrato_id)
  )
$$;

-- ---------- Activar RLS en todo ----------
alter table public.configuracion     enable row level security;
alter table public.propietarios      enable row level security;
alter table public.profiles          enable row level security;
alter table public.propiedades       enable row level security;
alter table public.unidades          enable row level security;
alter table public.inquilinos        enable row level security;
alter table public.contratos         enable row level security;
alter table public.liquidaciones     enable row level security;
alter table public.cargos            enable row level security;
alter table public.pagos             enable row level security;
alter table public.gastos            enable row level security;
alter table public.incidencias       enable row level security;
alter table public.recordatorios_log enable row level security;

-- ---------- Admin: todo ----------
do $$
declare t text;
begin
  foreach t in array array[
    'configuracion','propietarios','profiles','propiedades','unidades','inquilinos','contratos',
    'liquidaciones','cargos','pagos','gastos','incidencias','recordatorios_log'
  ] loop
    execute format(
      'create policy admin_all on public.%I for all to authenticated
         using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

-- ---------- Propietario: solo SELECT sobre lo suyo ----------
create policy propietario_ve_su_perfil on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy propietario_ve_su_registro on public.propietarios
  for select to authenticated using (id = (select public.mi_propietario_id()));

create policy propietario_ve_sus_propiedades on public.propiedades
  for select to authenticated using (propietario_id = (select public.mi_propietario_id()));

create policy propietario_ve_sus_unidades on public.unidades
  for select to authenticated using (public.unidad_es_mia(id));

create policy propietario_ve_sus_contratos on public.contratos
  for select to authenticated using (public.unidad_es_mia(unidad_id));

create policy propietario_ve_sus_cargos on public.cargos
  for select to authenticated using (public.contrato_es_mio(contrato_id));

create policy propietario_ve_sus_pagos on public.pagos
  for select to authenticated using (public.cargo_es_mio(cargo_id));

create policy propietario_ve_sus_gastos on public.gastos
  for select to authenticated using (public.unidad_es_mia(unidad_id));

create policy propietario_ve_sus_incidencias on public.incidencias
  for select to authenticated using (public.unidad_es_mia(unidad_id));

-- Solo liquidaciones pagadas (los borradores son internos).
create policy propietario_ve_sus_liquidaciones on public.liquidaciones
  for select to authenticated
  using (propietario_id = (select public.mi_propietario_id()) and estado = 'pagada');

-- inquilinos, configuracion, recordatorios_log: sin política de propietario → denegado.

-- ---------- Vista del portal: contrato + nombre del inquilino, sin teléfono/email/aval ----------
-- Vista con permisos del dueño (security_invoker=false, a propósito) filtrada por unidad_es_mia().
create view public.portal_contratos as
select c.id, c.unidad_id, c.estado, c.renta_mensual, c.deposito, c.dia_pago,
       c.fecha_inicio, c.fecha_fin, c.archivo_pdf,
       i.nombre as inquilino_nombre
  from public.contratos c
  join public.inquilinos i on i.id = c.inquilino_id
 where public.unidad_es_mia(c.unidad_id) or public.is_admin();

-- ---------- Privilegios ----------
-- anon: nada. authenticated: lo que RLS permita.
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables    from anon;
alter default privileges in schema public revoke all on functions from anon;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on public.portal_contratos to authenticated;

-- Solo helpers usados por políticas/UI. Las funciones de cron (actualizar_estados_cargos, etc.)
-- quedan sin EXECUTE para clientes: solo service_role.
grant execute on function
  public.is_admin(), public.mi_propietario_id(), public.unidad_es_mia(uuid),
  public.contrato_es_mio(uuid), public.cargo_es_mio(uuid), public.hoy_mx()
  to authenticated;
grant execute on function public.actualizar_estados_cargos() to service_role;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000003_storage.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 3 · Buckets privados + políticas de Storage
-- Convención de paths (el primer segmento decide quién puede leer):
--   comprobantes/{unidad_id}/pagos/{uuid}-{archivo}
--   comprobantes/{unidad_id}/gastos/{uuid}-{archivo}
--   contratos/{unidad_id}/{uuid}-{archivo}
--   incidencias/{unidad_id}/{uuid}-{archivo}
--   inquilinos/{inquilino_id}/{uuid}-{archivo}     ← solo admin (avales con datos personales)
-- Todo se sirve con signed URLs de vida corta; ningún bucket es público.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('comprobantes', 'comprobantes', false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
  ('contratos',    'contratos',    false, 10485760, array['application/pdf']),
  ('incidencias',  'incidencias',  false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic']),
  ('inquilinos',   'inquilinos',   false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

-- ¿El primer segmento del path es una unidad del propietario actual? (UUID inválido → false)
create function public.storage_unidad_es_mia(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.unidad_es_mia(split_part(p_name, '/', 1)::uuid)
    else false
  end
$$;
revoke all on function public.storage_unidad_es_mia(text) from public, anon;
grant execute on function public.storage_unidad_es_mia(text) to authenticated;

create policy anzu_admin_all on storage.objects
  for all to authenticated
  using (bucket_id in ('comprobantes','contratos','incidencias','inquilinos') and (select public.is_admin()))
  with check (bucket_id in ('comprobantes','contratos','incidencias','inquilinos') and (select public.is_admin()));

create policy anzu_propietario_lee_sus_archivos on storage.objects
  for select to authenticated
  using (bucket_id in ('comprobantes','contratos','incidencias') and public.storage_unidad_es_mia(name));

commit;

-- ---------------------------------------------------------------------------
-- 20260101000004_sync_estado_unidad.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 4 · El estado de la unidad sigue al contrato activo
--   con contrato 'activo'            → unidad 'rentada'
--   sin contrato activo y 'rentada'  → unidad 'vacia'
--   'mantenimiento' y 'vacia' sin contrato activo no se tocan
-- Vive en la base para que valga igual desde la app, un cron o el SQL editor.
-- =============================================================================
create function public.trg_sync_estado_unidad() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_unidad uuid;
begin
  for v_unidad in
    select distinct u from unnest(array[
      case when tg_op <> 'INSERT' then old.unidad_id end,
      case when tg_op <> 'DELETE' then new.unidad_id end
    ]) as u where u is not null
  loop
    if exists (select 1 from public.contratos where unidad_id = v_unidad and estado = 'activo') then
      update public.unidades set estado = 'rentada' where id = v_unidad and estado <> 'rentada';
    else
      update public.unidades set estado = 'vacia' where id = v_unidad and estado = 'rentada';
    end if;
  end loop;
  return null;
end $$;

create trigger trg_sync_estado_unidad
  after insert or update of estado, unidad_id or delete on public.contratos
  for each row execute function public.trg_sync_estado_unidad();

revoke all on function public.trg_sync_estado_unidad() from public, anon, authenticated;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000005_cobranza_reglas.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 5 · Reglas de cobranza e incidencias
--   · Un pago no puede exceder el saldo de su cargo (bloquea la fila del cargo: sin carreras).
--   · incidencias.resuelta_en se fija sola al resolver/cerrar y se limpia al reabrir.
-- =============================================================================
create function public.trg_pago_no_excede() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_monto numeric; v_otros numeric;
begin
  select monto into v_monto from public.cargos where id = new.cargo_id for update;
  select coalesce(sum(monto), 0) into v_otros from public.pagos where cargo_id = new.cargo_id and id <> new.id;
  if v_otros + new.monto > v_monto then
    raise exception 'El pago excede el saldo del cargo (saldo disponible: %)', to_char(v_monto - v_otros, 'FM999,999,990.00')
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger trg_pago_no_excede before insert or update of monto, cargo_id on public.pagos
  for each row execute function public.trg_pago_no_excede();

create function public.trg_incidencia_resuelta() returns trigger
language plpgsql as $$
begin
  if new.estado in ('resuelta', 'cerrada') then
    new.resuelta_en := coalesce(new.resuelta_en, public.hoy_mx());
  else
    new.resuelta_en := null;
  end if;
  return new;
end $$;

create trigger trg_incidencia_resuelta before insert or update of estado on public.incidencias
  for each row execute function public.trg_incidencia_resuelta();

revoke all on function public.trg_pago_no_excede(), public.trg_incidencia_resuelta() from public, anon, authenticated;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000006_liquidaciones.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 6 · Liquidaciones
--   · v_pagos_liquidables / v_gastos_liquidables: movimientos por propietario, con RLS del que consulta
--     (security_invoker). Son la ÚNICA definición de qué entra en una liquidación y alimentan también el portal.
--   · marcar_liquidacion_pagada(): cierra la liquidación de forma atómica: verifica que el borrador siga
--     vigente (mismos totales que los movimientos actuales), estampa pagos y gastos y la marca pagada.
-- Regla de alcance (base efectivo): entra todo pago/gasto cobrable SIN liquidar con fecha anterior al fin
-- del periodo. Así un movimiento capturado tarde nunca queda huérfano: cae en la siguiente liquidación abierta.
-- =============================================================================
create view public.v_pagos_liquidables with (security_invoker = true) as
select p.id as pago_id, p.fecha, p.monto, p.metodo, p.comprobante_path, p.liquidacion_id,
       pr.propietario_id, pr.nombre as propiedad, u.identificador as unidad, u.id as unidad_id,
       ca.periodo as periodo_cargo, co.id as contrato_id
  from public.pagos p
  join public.cargos ca      on ca.id = p.cargo_id
  join public.contratos co   on co.id = ca.contrato_id
  join public.unidades u     on u.id = co.unidad_id
  join public.propiedades pr on pr.id = u.propiedad_id;
-- Sin datos del inquilino a propósito: el propietario no puede leer `inquilinos` y la vista debe servir a ambos roles.

create view public.v_gastos_liquidables with (security_invoker = true) as
select g.id as gasto_id, g.fecha, g.concepto, g.categoria, g.monto, g.proveedor, g.comprobante_path,
       g.cobrar_a_propietario, g.liquidacion_id,
       pr.propietario_id, pr.nombre as propiedad, u.identificador as unidad, u.id as unidad_id
  from public.gastos g
  join public.unidades u     on u.id = g.unidad_id
  join public.propiedades pr on pr.id = u.propiedad_id;

grant select on public.v_pagos_liquidables, public.v_gastos_liquidables to authenticated;

create function public.marcar_liquidacion_pagada(p_id uuid, p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.liquidaciones;
  v_fin date;
  v_cobrado numeric;
  v_gastos numeric;
  v_pendiente date;
begin
  if not public.is_admin() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  select * into l from public.liquidaciones where id = p_id for update;
  if not found then
    raise exception 'La liquidación no existe' using errcode = 'check_violation';
  end if;
  if l.estado = 'pagada' then
    raise exception 'La liquidación ya está pagada' using errcode = 'check_violation';
  end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then
    raise exception 'La fecha de pago de la liquidación no puede ser futura' using errcode = 'check_violation';
  end if;

  -- El arrastre de saldos exige cerrar en orden.
  select min(periodo) into v_pendiente from public.liquidaciones
   where propietario_id = l.propietario_id and estado = 'borrador' and periodo < l.periodo;
  if v_pendiente is not null then
    raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_pendiente, 'YYYY-MM')
      using errcode = 'check_violation';
  end if;

  v_fin := (l.periodo + interval '1 month')::date;

  -- Bloquea los movimientos candidatos mientras se verifica y estampa.
  perform 1 from public.pagos where id in (
    select pago_id from public.v_pagos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null) for update;
  perform 1 from public.gastos where id in (
    select gasto_id from public.v_gastos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario) for update;

  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario;

  if v_cobrado <> l.rentas_cobradas or v_gastos <> l.gastos then
    raise exception 'La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada'
      using errcode = 'check_violation';
  end if;

  update public.pagos set liquidacion_id = l.id
   where id in (select pago_id from public.v_pagos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null);
  update public.gastos set liquidacion_id = l.id
   where id in (select gasto_id from public.v_gastos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario);

  update public.liquidaciones
     set estado = 'pagada', fecha_pago = p_fecha, pagada_por = auth.uid()
   where id = l.id;
end $$;

revoke all on function public.marcar_liquidacion_pagada(uuid, date) from public, anon;
grant execute on function public.marcar_liquidacion_pagada(uuid, date) to authenticated; -- valida is_admin() adentro

commit;

-- ---------------------------------------------------------------------------
-- 20260101000007_storage_propietario.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 7 · El propietario solo lee lo que el portal le muestra
-- Antes podía leer cualquier archivo de la carpeta de su unidad. Eso incluía los comprobantes de pago de
-- los inquilinos (transferencias con datos bancarios) y el PDF del contrato (datos personales del inquilino).
-- Ahora, con el mismo criterio que el portal (nombre del inquilino, sin teléfono/aval/contrato):
--   comprobantes/{unidad}/gastos/…   ✔ (gastos con comprobante)
--   incidencias/{unidad}/…           ✔ (fotos)
--   comprobantes/{unidad}/pagos/…    ✘      contratos/…   ✘      inquilinos/…   ✘
-- =============================================================================
drop policy anzu_propietario_lee_sus_archivos on storage.objects;

create policy anzu_propietario_lee_sus_archivos on storage.objects
  for select to authenticated
  using (
    public.storage_unidad_es_mia(name)
    and (
      bucket_id = 'incidencias'
      or (bucket_id = 'comprobantes' and split_part(name, '/', 2) = 'gastos')
    )
  );

commit;

-- ---------------------------------------------------------------------------
-- 20260101000008_service_role.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 8 · Privilegios explícitos de service_role
-- service_role salta RLS pero NO los privilegios de tabla. Los proyectos de Supabase suelen concederlos por defecto,
-- pero no es una garantía (cambia con la configuración de la Data API). Se declaran aquí para no depender de ello:
-- los usan la creación de accesos de propietarios, scripts/crear-admin.mjs, /api/health y los crons.
-- =============================================================================
grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000009_datos_pago.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 9 · Datos de pago para los recordatorios
-- Texto libre (banco, CLABE, beneficiario…) que se agrega al mensaje de WhatsApp de cobranza.
-- Es repetible (if not exists): puedes ejecutarla sola en una base que ya tenía las migraciones 1–8.
-- Se edita en /admin/configuracion. No es secreto: son datos de depósito que ya se comparten con el inquilino.
-- =============================================================================
alter table public.configuracion
  add column if not exists datos_pago text check (datos_pago is null or length(datos_pago) <= 500);

commit;

-- ---------------------------------------------------------------------------
-- 20260101000010_action_log_y_agent.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 10 · Registro de acciones (action_log), contexto de actor y rol `agent`
--
--  · action_log: bitácora APPEND-ONLY de lo que hacen personas y agentes. Solo se escribe con log_action(),
--    que únicamente llaman las demás funciones (nadie la ejecuta directamente).
--  · contexto_actor(): decide QUIÉN actúa a partir de la sesión de Postgres, nunca de un parámetro:
--       session_user = 'agent'            → agente (n8n conectado directo a la base)
--       rol 'service_role'                → sistema (crons / servidor de la app)
--       rol 'authenticated' + admin       → persona (auth.uid())
--       sesión directa postgres/supabase_admin → persona «db:…» (SQL Editor)
--  · Rol `agent`: sin acceso a ninguna tabla; solo EXECUTE de una lista cerrada de funciones.
--    La contraseña NO está en el repositorio: se define por fuera (README, «Rol agent»).
-- =============================================================================

create type public.actor_tipo as enum ('agent', 'human');

-- ---------- Minutos estimados por tipo de acción (configurable) ----------
create table public.action_minutes (
  action_type text primary key,
  minutes     numeric(8,2) not null check (minutes >= 0)
);
insert into public.action_minutes (action_type, minutes) values
  ('charges_generated', 5), ('charge_created', 0), ('charge_updated', 2), ('charge_deleted', 1), ('charge_states_updated', 0),
  ('payment_registered', 3), ('payment_deleted', 2),
  ('expense_registered', 4), ('expense_updated', 2), ('expense_deleted', 1),
  ('incident_created', 5), ('incident_updated', 2), ('incident_deleted', 1),
  ('settlement_generated', 10), ('settlement_draft_deleted', 1), ('settlement_paid', 6),
  ('reminder_marked_sent', 1), ('reminder_unmarked', 0);

-- ---------- Bitácora ----------
-- Sin llaves foráneas a propósito: la historia debe sobrevivir si se borra la unidad o el contrato.
create table public.action_log (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid,
  contract_id uuid,
  actor_type  public.actor_tipo not null,
  actor_id    text not null,
  action_type text not null check (length(action_type) between 1 and 80),
  minutes     numeric(8,2) not null default 0 check (minutes >= 0),
  approved_by text,
  payload     jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at  timestamptz not null default now()
);
create index action_log_created_idx  on public.action_log (created_at desc);
create index action_log_unit_idx     on public.action_log (unit_id, created_at desc) where unit_id is not null;
create index action_log_contract_idx on public.action_log (contract_id, created_at desc) where contract_id is not null;
create index action_log_type_idx     on public.action_log (action_type, created_at desc);

create function public.trg_action_log_inmutable() returns trigger
language plpgsql as $$
begin
  raise exception 'El registro de acciones es de solo escritura: no se modifica ni se borra' using errcode = 'P0001';
end $$;
create trigger trg_inmutable before update or delete on public.action_log
  for each row execute function public.trg_action_log_inmutable();
create trigger trg_inmutable_truncate before truncate on public.action_log
  for each statement execute function public.trg_action_log_inmutable();

alter table public.action_log     enable row level security;
alter table public.action_minutes enable row level security;
create policy admin_lee on public.action_log for select to authenticated using ((select public.is_admin()));
create policy admin_all on public.action_minutes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- El propietario no tiene política: no ve nada. Nadie escribe directo (solo log_action).
revoke all on public.action_log     from anon, authenticated, service_role;
revoke all on public.action_minutes from anon;
grant select on public.action_log to authenticated;

-- ---------- Una sesión de agente jamás cuenta como persona ----------
-- (un agente podría fijar request.jwt.claims con set_config para hacerse pasar por un admin)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select session_user <> 'agent'
     and exists (select 1 from public.profiles where id = auth.uid() and rol = 'admin')
$$;

-- ---------- Quién actúa ----------
-- p_agente = false → la función rechaza a `agent` aunque alguien olvide revocarle el EXECUTE (defensa en profundidad).
create function public.contexto_actor(
  p_etiqueta text default null, p_agente boolean default false, out tipo public.actor_tipo, out id text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_rol text := coalesce(nullif(current_setting('role', true), ''), 'none');
  v_etq text := nullif(left(btrim(coalesce(p_etiqueta, '')), 60), '');
begin
  if session_user = 'agent' then
    if not p_agente then
      raise exception 'Esta operación no está permitida para agentes' using errcode = '42501';
    end if;
    tipo := 'agent'; id := 'agent:' || coalesce(v_etq, 'n8n'); return;
  end if;
  if v_rol = 'service_role' then
    tipo := 'agent'; id := 'system:' || coalesce(v_etq, 'app'); return;
  end if;
  if v_rol = 'authenticated' and public.is_admin() then
    tipo := 'human'; id := auth.uid()::text; return;
  end if;
  if v_rol in ('none', 'postgres') and session_user in ('postgres', 'supabase_admin') then
    tipo := 'human'; id := 'db:' || session_user; return;
  end if;
  raise exception 'No autorizado' using errcode = '42501';
end $$;

-- ---------- Registrar una acción (solo la llaman otras funciones) ----------
create function public.log_action(
  p_action_type text, p_actor_tipo public.actor_tipo, p_actor_id text,
  p_unit_id uuid default null, p_contract_id uuid default null,
  p_minutes numeric default null, p_approved_by text default null, p_payload jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_minutes is not null and p_minutes < 0 then
    raise exception 'Los minutos no pueden ser negativos' using errcode = 'P0001';
  end if;
  insert into public.action_log (unit_id, contract_id, actor_type, actor_id, action_type, minutes, approved_by, payload)
  values (
    p_unit_id, p_contract_id, p_actor_tipo, p_actor_id, p_action_type,
    coalesce(p_minutes, (select m.minutes from public.action_minutes m where m.action_type = p_action_type), 0),
    p_approved_by, coalesce(p_payload, '{}'::jsonb)
  ) returning id into v_id;
  return v_id;
end $$;

-- Internas: nadie las ejecuta directamente (las funciones SECURITY DEFINER las llaman como dueño).
revoke all on function public.contexto_actor(text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.log_action(text, public.actor_tipo, text, uuid, uuid, numeric, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.trg_action_log_inmutable() from public, anon, authenticated, service_role;

-- ---------- Rol `agent` (n8n) ----------
-- LOGIN sin contraseña: no puede conectarse hasta que alguien la defina por fuera (alter role agent password '…').
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'agent') then
    create role agent login nosuperuser nocreatedb nocreaterole noinherit nobypassrls connection limit 5;
  end if;
end $$;
alter role agent set statement_timeout = '15s';
alter role agent set lock_timeout = '5s';
alter role agent set idle_in_transaction_session_timeout = '30s';

grant usage on schema public to agent;
revoke create on schema public from agent;
-- Sin permisos de tabla: lo único que se le concede son EXECUTE puntuales (y, en fases futuras, vistas agent_*).
revoke all on all tables    in schema public from agent;
revoke all on all sequences in schema public from agent;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000011_metodo_pago_spei.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 11 · Método de pago: SPEI y «otro»
-- 'transferencia' pasa a llamarse 'spei' (las filas existentes cambian solas) y se agrega 'otro'.
-- Va en su propia migración: un valor nuevo de enum no se puede usar en la misma transacción que lo agrega.
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
              where t.typname = 'metodo_pago' and e.enumlabel = 'transferencia') then
    alter type public.metodo_pago rename value 'transferencia' to 'spei';
  end if;
end $$;

alter type public.metodo_pago add value if not exists 'otro';

commit;

-- ---------------------------------------------------------------------------
-- 20260101000012_campos_inquilino_y_cargo.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 12 · Datos para evaluar inquilinos y contador de recordatorios
-- Inquilinos: ingreso, empleo, buró y referencias (base de la evaluación de la Fase 5). Solo admin los ve
-- (el propietario no tiene política sobre `inquilinos`).
-- Cargos: cuántos recordatorios de cobranza se han enviado de ese cargo.
-- Repetible (if not exists).
-- =============================================================================
alter table public.inquilinos
  add column if not exists ingreso_mensual_declarado numeric(12,2)
    check (ingreso_mensual_declarado is null or ingreso_mensual_declarado >= 0),
  add column if not exists ingreso_verificado boolean not null default false,
  add column if not exists empleador text check (empleador is null or length(empleador) <= 200),
  add column if not exists antiguedad_meses integer check (antiguedad_meses is null or antiguedad_meses between 0 and 1200),
  -- null = sin consulta. sin_historial: no hay registro crediticio (no es un atraso).
  add column if not exists buro_resultado text
    check (buro_resultado is null or buro_resultado in ('sin_historial', 'sin_atrasos', 'atrasos_leves', 'atrasos_graves')),
  -- Arreglo de objetos {nombre, telefono, relacion}; la forma la valida la app (zod), la base exige un arreglo acotado.
  add column if not exists referencias jsonb not null default '[]'::jsonb
    check (jsonb_typeof(referencias) = 'array' and jsonb_array_length(referencias) <= 10);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inquilinos_ingreso_verificado_requiere_ingreso') then
    alter table public.inquilinos add constraint inquilinos_ingreso_verificado_requiere_ingreso
      check (not ingreso_verificado or ingreso_mensual_declarado is not null);
  end if;
end $$;

alter table public.cargos
  add column if not exists recordatorios_enviados integer not null default 0 check (recordatorios_enviados >= 0);

commit;

-- ---------------------------------------------------------------------------
-- 20260101000013_operaciones_rpc.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 13 · Operaciones que cambian dinero o estados, como funciones de Postgres
--
-- Todas: SECURITY DEFINER, search_path vacío, validan quién llama con contexto_actor() y escriben en action_log.
-- La app (admin) y n8n las llaman igual, por RPC. Después de esta migración NADIE puede escribir directo en
-- pagos, cargos, gastos, incidencias, liquidaciones ni recordatorios_log (se revoca INSERT/UPDATE/DELETE a
-- authenticated y service_role): el registro de acciones no se puede saltar.
--
-- Mensajes de error con errcode P0001: están redactados para la persona operadora y la app los muestra tal cual.
-- Convención: cada función termina con revoke a public/anon/authenticated/service_role/agent y grants explícitos
-- (en Postgres toda función nueva es ejecutable por PUBLIC si no se revoca).
-- =============================================================================

-- ---------- Utilidades internas ----------
create function public.actor_uuid(p_id text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_id::uuid end
$$;
revoke all on function public.actor_uuid(text) from public, anon, authenticated, service_role, agent;

-- ---------- Cargos ----------
-- Genera los cargos de un periodo. Regla: se genera si el vencimiento (día de pago) cae dentro de la vigencia del
-- contrato; sin prorrateo; idempotente (índice único contrato+periodo, ON CONFLICT DO NOTHING).
create function public.generate_charges(p_periodo date, p_actor_id text default null, p_minutes numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a record; r record; v_vence date; v_cargo uuid;
  v_creados integer := 0; v_ya integer := 0; v_omitidos integer := 0; v_contratos uuid[] := '{}';
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if p_periodo is null or extract(day from p_periodo) <> 1 then
    raise exception 'El periodo debe ser el primer día del mes' using errcode = 'P0001';
  end if;
  if p_periodo > date_trunc('month', public.hoy_mx())::date then
    raise exception 'No se generan cargos de meses futuros' using errcode = 'P0001';
  end if;

  for r in
    select c.id, c.unidad_id, c.renta_mensual, c.dia_pago, c.fecha_inicio, c.fecha_fin
      from public.contratos c where c.estado = 'activo' order by c.id
  loop
    if exists (select 1 from public.cargos x where x.contrato_id = r.id and x.periodo = p_periodo) then
      v_ya := v_ya + 1; continue;
    end if;
    v_vence := p_periodo + (r.dia_pago - 1);
    if v_vence < r.fecha_inicio or v_vence > r.fecha_fin then
      v_omitidos := v_omitidos + 1; continue;
    end if;
    v_cargo := null;
    insert into public.cargos (contrato_id, periodo, monto, vence)
    values (r.id, p_periodo, r.renta_mensual, v_vence)
    on conflict (contrato_id, periodo) do nothing
    returning id into v_cargo;
    if v_cargo is null then
      v_ya := v_ya + 1;            -- otra ejecución lo creó en paralelo
    else
      v_creados := v_creados + 1;
      v_contratos := v_contratos || r.id;
      perform public.log_action('charge_created', a.tipo, a.id, r.unidad_id, r.id, 0, null,
        jsonb_build_object('cargo_id', v_cargo, 'periodo', p_periodo, 'monto', r.renta_mensual, 'vence', v_vence));
    end if;
  end loop;

  if v_creados > 0 then
    perform public.log_action('charges_generated', a.tipo, a.id, null, null, p_minutes, null,
      jsonb_build_object('periodo', p_periodo, 'creados', v_creados, 'ya_existian', v_ya, 'omitidos', v_omitidos, 'contratos', v_contratos));
  end if;
  return jsonb_build_object('periodo', p_periodo, 'creados', v_creados, 'ya_existian', v_ya, 'omitidos', v_omitidos);
end $$;

create function public.update_charge(p_cargo_id uuid, p_monto numeric, p_vence date, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; c record; v_pagado numeric;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, ca.monto, ca.vence, ca.contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id
   where ca.id = p_cargo_id for update of ca;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_vence is null then raise exception 'Indica la fecha de vencimiento' using errcode = 'P0001'; end if;
  select coalesce(sum(monto), 0) into v_pagado from public.pagos where cargo_id = p_cargo_id;
  if p_monto < v_pagado then
    raise exception 'Ya se pagó más que eso: el monto no puede ser menor a $%', to_char(v_pagado, 'FM999,999,990.00') using errcode = 'P0001';
  end if;
  update public.cargos set monto = p_monto, vence = p_vence where id = p_cargo_id; -- el trigger recalcula el estado
  perform public.log_action('charge_updated', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('cargo_id', p_cargo_id, 'monto_antes', c.monto, 'monto_despues', p_monto, 'vence_antes', c.vence, 'vence_despues', p_vence));
end $$;

create function public.delete_charge(p_cargo_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; c record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, ca.monto, ca.periodo, ca.contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id
   where ca.id = p_cargo_id for update of ca;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  if exists (select 1 from public.pagos where cargo_id = p_cargo_id) then
    raise exception 'Este cargo ya tiene pagos y no se puede eliminar. Quita primero los pagos.' using errcode = 'P0001';
  end if;
  delete from public.recordatorios_log where cargo_id = p_cargo_id; -- solo marcas de «enviado»
  delete from public.cargos where id = p_cargo_id;
  perform public.log_action('charge_deleted', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('cargo_id', p_cargo_id, 'periodo', c.periodo, 'monto', c.monto));
end $$;

-- ---------- Pagos ----------
create function public.register_payment(
  p_cargo_id uuid, p_monto numeric, p_fecha date, p_metodo public.metodo_pago,
  p_comprobante_path text default null, p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; c record; v_id uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, co.id as contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del pago no puede ser futura' using errcode = 'P0001'; end if;
  if p_metodo is null then raise exception 'Selecciona el método de pago' using errcode = 'P0001'; end if;

  -- trg_pago_no_excede impide pasarse del saldo; trg_pagos_recalcular actualiza el estado del cargo.
  insert into public.pagos (cargo_id, monto, fecha, metodo, comprobante_path, registrado_por)
  values (p_cargo_id, p_monto, p_fecha, p_metodo, p_comprobante_path, public.actor_uuid(a.id))
  returning id into v_id;

  perform public.log_action('payment_registered', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('pago_id', v_id, 'cargo_id', p_cargo_id, 'monto', p_monto, 'fecha', p_fecha, 'metodo', p_metodo, 'con_comprobante', p_comprobante_path is not null));
  return v_id;
end $$;

create function public.delete_payment(p_pago_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; p record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select pa.id, pa.cargo_id, pa.monto, pa.metodo, co.id as contrato_id, co.unidad_id into p
    from public.pagos pa join public.cargos ca on ca.id = pa.cargo_id join public.contratos co on co.id = ca.contrato_id
   where pa.id = p_pago_id;
  if not found then raise exception 'El pago no existe' using errcode = 'P0001'; end if;
  delete from public.pagos where id = p_pago_id;   -- bloquea_si_liquidado impide borrar pagos de una liquidación pagada
  perform public.log_action('payment_deleted', a.tipo, a.id, p.unidad_id, p.contrato_id, p_minutes, null,
    jsonb_build_object('pago_id', p_pago_id, 'cargo_id', p.cargo_id, 'monto', p.monto, 'metodo', p.metodo));
end $$;

-- ---------- Gastos ----------
create function public.register_expense(
  p_unidad_id uuid, p_concepto text, p_categoria public.categoria_gasto, p_monto numeric, p_fecha date,
  p_proveedor text default null, p_cobrar boolean default true, p_comprobante_path text default null,
  p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; v_id uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if not exists (select 1 from public.unidades where id = p_unidad_id) then raise exception 'La unidad no existe' using errcode = 'P0001'; end if;
  if p_concepto is null or btrim(p_concepto) = '' then raise exception 'Describe el gasto' using errcode = 'P0001'; end if;
  if p_categoria is null then raise exception 'Selecciona la categoría' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del gasto no puede ser futura' using errcode = 'P0001'; end if;

  insert into public.gastos (unidad_id, concepto, categoria, monto, fecha, proveedor, cobrar_a_propietario, comprobante_path, registrado_por)
  values (p_unidad_id, btrim(p_concepto), p_categoria, p_monto, p_fecha, nullif(btrim(coalesce(p_proveedor, '')), ''),
          coalesce(p_cobrar, true), p_comprobante_path, public.actor_uuid(a.id))
  returning id into v_id;

  perform public.log_action('expense_registered', a.tipo, a.id, p_unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', v_id, 'monto', p_monto, 'categoria', p_categoria, 'cobrar_a_propietario', coalesce(p_cobrar, true), 'con_comprobante', p_comprobante_path is not null));
  return v_id;
end $$;

-- p_comprobante_path null = conservar el actual.
create function public.update_expense(
  p_gasto_id uuid, p_concepto text, p_categoria public.categoria_gasto, p_monto numeric, p_fecha date,
  p_proveedor text default null, p_cobrar boolean default true, p_comprobante_path text default null,
  p_actor_id text default null, p_minutes numeric default null
) returns void language plpgsql security definer set search_path = '' as $$
declare a record; g record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, monto, concepto into g from public.gastos where id = p_gasto_id for update;
  if not found then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  if p_concepto is null or btrim(p_concepto) = '' then raise exception 'Describe el gasto' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del gasto no puede ser futura' using errcode = 'P0001'; end if;

  update public.gastos  -- bloquear_si_liquidado impide editar gastos de una liquidación pagada
     set concepto = btrim(p_concepto), categoria = p_categoria, monto = p_monto, fecha = p_fecha,
         proveedor = nullif(btrim(coalesce(p_proveedor, '')), ''), cobrar_a_propietario = coalesce(p_cobrar, true),
         comprobante_path = coalesce(p_comprobante_path, comprobante_path)
   where id = p_gasto_id;
  perform public.log_action('expense_updated', a.tipo, a.id, g.unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', p_gasto_id, 'monto_antes', g.monto, 'monto_despues', p_monto));
end $$;

create function public.delete_expense(p_gasto_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; g record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, monto, concepto into g from public.gastos where id = p_gasto_id;
  if not found then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  delete from public.gastos where id = p_gasto_id;
  perform public.log_action('expense_deleted', a.tipo, a.id, g.unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', p_gasto_id, 'monto', g.monto, 'concepto', g.concepto));
end $$;

-- ---------- Incidencias ----------
-- La única que puede ejecutar un agente en esta fase.
create function public.create_incident(
  p_unidad_id uuid, p_descripcion text, p_prioridad public.prioridad default 'media',
  p_fotos text[] default '{}', p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; v_id uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, true);
  if not exists (select 1 from public.unidades where id = p_unidad_id) then raise exception 'La unidad no existe' using errcode = 'P0001'; end if;
  if p_descripcion is null or btrim(p_descripcion) = '' then raise exception 'Describe la incidencia' using errcode = 'P0001'; end if;
  if length(p_descripcion) > 2000 then raise exception 'La descripción es demasiado larga (máximo 2000 caracteres)' using errcode = 'P0001'; end if;
  if coalesce(cardinality(p_fotos), 0) > 10 then raise exception 'Máximo 10 fotos por incidencia' using errcode = 'P0001'; end if;

  insert into public.incidencias (unidad_id, descripcion, prioridad, fotos)
  values (p_unidad_id, btrim(p_descripcion), coalesce(p_prioridad, 'media'), coalesce(p_fotos, '{}'))
  returning id into v_id;

  perform public.log_action('incident_created', a.tipo, a.id, p_unidad_id, null, p_minutes, null,
    jsonb_build_object('incidencia_id', v_id, 'prioridad', coalesce(p_prioridad, 'media'), 'fotos', coalesce(cardinality(p_fotos), 0)));
  return v_id;
end $$;

-- p_fotos null = conservar las actuales.
create function public.update_incident(
  p_incidencia_id uuid, p_descripcion text, p_prioridad public.prioridad, p_estado public.estado_incidencia,
  p_fotos text[] default null, p_actor_id text default null, p_minutes numeric default null
) returns void language plpgsql security definer set search_path = '' as $$
declare a record; i record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, estado, prioridad into i from public.incidencias where id = p_incidencia_id for update;
  if not found then raise exception 'La incidencia no existe' using errcode = 'P0001'; end if;
  if p_descripcion is null or btrim(p_descripcion) = '' then raise exception 'Describe la incidencia' using errcode = 'P0001'; end if;
  if length(p_descripcion) > 2000 then raise exception 'La descripción es demasiado larga (máximo 2000 caracteres)' using errcode = 'P0001'; end if;
  if p_prioridad is null or p_estado is null then raise exception 'Indica prioridad y estado' using errcode = 'P0001'; end if;
  if p_fotos is not null and cardinality(p_fotos) > 10 then raise exception 'Máximo 10 fotos por incidencia' using errcode = 'P0001'; end if;

  update public.incidencias  -- trg_incidencia_resuelta fija/limpia resuelta_en según el estado
     set descripcion = btrim(p_descripcion), prioridad = p_prioridad, estado = p_estado, fotos = coalesce(p_fotos, fotos)
   where id = p_incidencia_id;
  perform public.log_action('incident_updated', a.tipo, a.id, i.unidad_id, null, p_minutes, null,
    jsonb_build_object('incidencia_id', p_incidencia_id, 'estado_antes', i.estado, 'estado_despues', p_estado,
                       'prioridad_antes', i.prioridad, 'prioridad_despues', p_prioridad));
end $$;

create function public.delete_incident(p_incidencia_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; i record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, descripcion into i from public.incidencias where id = p_incidencia_id;
  if not found then raise exception 'La incidencia no existe' using errcode = 'P0001'; end if;
  delete from public.incidencias where id = p_incidencia_id;
  perform public.log_action('incident_deleted', a.tipo, a.id, i.unidad_id, null, p_minutes, null,
    jsonb_build_object('incidencia_id', p_incidencia_id));
end $$;

-- ---------- Liquidaciones ----------
-- TEMPORAL (Fase 1): guarda un borrador calculado por la app. En la Fase 3 lo sustituye generate_settlement(),
-- que calcula dentro de Postgres. La identidad del neto la verifica el CHECK de la tabla.
create function public.save_settlement_draft(
  p_propietario_id uuid, p_periodo date, p_rentas_cobradas numeric, p_comision_pct numeric, p_comision numeric,
  p_gastos numeric, p_saldo_anterior numeric, p_neto numeric, p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; v_id uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if p_periodo is null or extract(day from p_periodo) <> 1 then raise exception 'El periodo debe ser el primer día del mes' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.propietarios where id = p_propietario_id) then raise exception 'El propietario no existe' using errcode = 'P0001'; end if;

  insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, saldo_anterior, neto, estado)
  values (p_propietario_id, p_periodo, p_rentas_cobradas, p_comision_pct, p_comision, p_gastos, coalesce(p_saldo_anterior, 0), p_neto, 'borrador')
  on conflict (propietario_id, periodo) do update
    set rentas_cobradas = excluded.rentas_cobradas, comision_pct = excluded.comision_pct, comision = excluded.comision,
        gastos = excluded.gastos, saldo_anterior = excluded.saldo_anterior, neto = excluded.neto
    where public.liquidaciones.estado = 'borrador'
  returning id into v_id;
  if v_id is null then
    raise exception 'La liquidación de ese periodo ya está pagada y no se puede modificar' using errcode = 'check_violation';
  end if;

  perform public.log_action('settlement_generated', a.tipo, a.id, null, null, p_minutes, null,
    jsonb_build_object('liquidacion_id', v_id, 'propietario_id', p_propietario_id, 'periodo', p_periodo,
                       'rentas_cobradas', p_rentas_cobradas, 'comision', p_comision, 'gastos', p_gastos, 'neto', p_neto));
  return v_id;
end $$;

create function public.delete_settlement_draft(p_liquidacion_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; l record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, propietario_id, periodo, estado into l from public.liquidaciones where id = p_liquidacion_id for update;
  if not found then raise exception 'La liquidación no existe' using errcode = 'P0001'; end if;
  if l.estado <> 'borrador' then
    raise exception 'Solo se pueden eliminar liquidaciones en borrador' using errcode = 'check_violation';
  end if;
  delete from public.liquidaciones where id = p_liquidacion_id;
  perform public.log_action('settlement_draft_deleted', a.tipo, a.id, null, null, p_minutes, null,
    jsonb_build_object('liquidacion_id', p_liquidacion_id, 'propietario_id', l.propietario_id, 'periodo', l.periodo));
end $$;

-- Cierre atómico (migración 6) ahora con actor y registro de acciones. Misma lógica.
create or replace function public.marcar_liquidacion_pagada(p_id uuid, p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a record;
  l public.liquidaciones;
  v_fin date;
  v_cobrado numeric;
  v_gastos numeric;
  v_pendiente date;
begin
  select * into a from public.contexto_actor(null, false);

  select * into l from public.liquidaciones where id = p_id for update;
  if not found then
    raise exception 'La liquidación no existe' using errcode = 'check_violation';
  end if;
  if l.estado = 'pagada' then
    raise exception 'La liquidación ya está pagada' using errcode = 'check_violation';
  end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then
    raise exception 'La fecha de pago de la liquidación no puede ser futura' using errcode = 'check_violation';
  end if;

  -- El arrastre de saldos exige cerrar en orden.
  select min(periodo) into v_pendiente from public.liquidaciones
   where propietario_id = l.propietario_id and estado = 'borrador' and periodo < l.periodo;
  if v_pendiente is not null then
    raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_pendiente, 'YYYY-MM')
      using errcode = 'check_violation';
  end if;

  v_fin := (l.periodo + interval '1 month')::date;

  -- Bloquea los movimientos candidatos mientras se verifica y estampa.
  perform 1 from public.pagos where id in (
    select pago_id from public.v_pagos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null) for update;
  perform 1 from public.gastos where id in (
    select gasto_id from public.v_gastos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario) for update;

  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario;

  if v_cobrado <> l.rentas_cobradas or v_gastos <> l.gastos then
    raise exception 'La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada'
      using errcode = 'check_violation';
  end if;

  update public.pagos set liquidacion_id = l.id
   where id in (select pago_id from public.v_pagos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null);
  update public.gastos set liquidacion_id = l.id
   where id in (select gasto_id from public.v_gastos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario);

  update public.liquidaciones
     set estado = 'pagada', fecha_pago = p_fecha, pagada_por = public.actor_uuid(a.id)
   where id = l.id;

  perform public.log_action('settlement_paid', a.tipo, a.id, null, null, null, null,
    jsonb_build_object('liquidacion_id', l.id, 'propietario_id', l.propietario_id, 'periodo', l.periodo,
                       'neto', l.neto, 'fecha_pago', p_fecha));
end $$;

-- ---------- Recordatorios de cobranza (marcado manual) ----------
create function public.register_reminder_sent(p_cargo_id uuid, p_tipo public.tipo_recordatorio, p_actor_id text default null, p_minutes numeric default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare a record; c record; v_log uuid; v_total integer;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, co.id as contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;

  insert into public.recordatorios_log (cargo_id, tipo, fecha, marcado_enviado_en, por)
  values (p_cargo_id, p_tipo, public.hoy_mx(), now(), public.actor_uuid(a.id))
  on conflict (cargo_id, tipo, fecha) do nothing
  returning id into v_log;

  if v_log is not null then   -- solo la primera marca del día suma al contador
    update public.cargos set recordatorios_enviados = recordatorios_enviados + 1 where id = p_cargo_id
    returning recordatorios_enviados into v_total;
    perform public.log_action('reminder_marked_sent', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
      jsonb_build_object('cargo_id', p_cargo_id, 'tipo', p_tipo, 'recordatorios_enviados', v_total));
  else
    select recordatorios_enviados into v_total from public.cargos where id = p_cargo_id;
  end if;
  return v_total;
end $$;

create function public.undo_reminder_sent(p_cargo_id uuid, p_tipo public.tipo_recordatorio, p_actor_id text default null, p_minutes numeric default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare a record; c record; v_borrados integer; v_total integer;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, co.id as contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;

  delete from public.recordatorios_log where cargo_id = p_cargo_id and tipo = p_tipo and fecha = public.hoy_mx();
  get diagnostics v_borrados = row_count;
  if v_borrados > 0 then
    update public.cargos set recordatorios_enviados = greatest(recordatorios_enviados - 1, 0) where id = p_cargo_id
    returning recordatorios_enviados into v_total;
    perform public.log_action('reminder_unmarked', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
      jsonb_build_object('cargo_id', p_cargo_id, 'tipo', p_tipo, 'recordatorios_enviados', v_total));
  else
    select recordatorios_enviados into v_total from public.cargos where id = p_cargo_id;
  end if;
  return v_total;
end $$;

-- ---------- Cron diario: ahora registra cuántos estados cambió ----------
create or replace function public.actualizar_estados_cargos() returns integer
language plpgsql security definer set search_path = '' as $$
declare a record; v_gracia integer; v_n integer;
begin
  select * into a from public.contexto_actor('cron', false);
  select dias_gracia into v_gracia from public.configuracion where id = 1;
  with calc as (
    select c.id,
           public.calcular_estado_cargo(c.monto, coalesce(sum(p.monto), 0), c.vence, v_gracia, public.hoy_mx()) as nuevo
      from public.cargos c
      left join public.pagos p on p.cargo_id = c.id
     where c.estado <> 'pagado'
     group by c.id
  )
  update public.cargos c set estado = calc.nuevo
    from calc
   where c.id = calc.id and c.estado <> calc.nuevo;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.log_action('charge_states_updated', a.tipo, a.id, null, null, null, null, jsonb_build_object('actualizados', v_n));
  end if;
  return v_n;
end $$;

-- ---------- Privilegios: nadie escribe directo en las tablas de dinero/estado ----------
revoke insert, update, delete, truncate on
  public.pagos, public.cargos, public.gastos, public.incidencias, public.liquidaciones, public.recordatorios_log
  from anon, authenticated, service_role;

-- ---------- Funciones internas: service_role tampoco las ejecuta directo ----------
-- La migración 8 le concedió EXECUTE sobre todas las funciones del esquema. Las de triggers y las auxiliares son
-- del dueño de la base; los crons y el servidor solo deben usar las funciones de operación de más abajo.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and (p.proname like 'trg\_%' or p.proname in ('set_updated_at', 'bloquear_si_liquidado', 'bloquear_liquidacion_pagada', 'recalcular_estado_cargo'))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role, agent', f.firma);
  end loop;
end $$;

-- ---------- Privilegios de ejecución (explícitos, función por función) ----------
revoke all on function public.generate_charges(date, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.update_charge(uuid, numeric, date, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.delete_charge(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.register_payment(uuid, numeric, date, public.metodo_pago, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.delete_payment(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.register_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.update_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.delete_expense(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.create_incident(uuid, text, public.prioridad, text[], text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.update_incident(uuid, text, public.prioridad, public.estado_incidencia, text[], text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.delete_incident(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.save_settlement_draft(uuid, date, numeric, numeric, numeric, numeric, numeric, numeric, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.delete_settlement_draft(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.register_reminder_sent(uuid, public.tipo_recordatorio, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.undo_reminder_sent(uuid, public.tipo_recordatorio, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.marcar_liquidacion_pagada(uuid, date) from public, anon, authenticated, service_role, agent;
revoke all on function public.actualizar_estados_cargos() from public, anon, authenticated, service_role, agent;

-- Personas administradoras (sesión autenticada; contexto_actor valida que sea admin)
grant execute on function public.update_charge(uuid, numeric, date, text, numeric) to authenticated;
grant execute on function public.delete_charge(uuid, text, numeric) to authenticated;
grant execute on function public.register_payment(uuid, numeric, date, public.metodo_pago, text, text, numeric) to authenticated;
grant execute on function public.delete_payment(uuid, text, numeric) to authenticated;
grant execute on function public.register_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) to authenticated;
grant execute on function public.update_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) to authenticated;
grant execute on function public.delete_expense(uuid, text, numeric) to authenticated;
grant execute on function public.update_incident(uuid, text, public.prioridad, public.estado_incidencia, text[], text, numeric) to authenticated;
grant execute on function public.delete_incident(uuid, text, numeric) to authenticated;
grant execute on function public.save_settlement_draft(uuid, date, numeric, numeric, numeric, numeric, numeric, numeric, text, numeric) to authenticated;
grant execute on function public.delete_settlement_draft(uuid, text, numeric) to authenticated;
grant execute on function public.register_reminder_sent(uuid, public.tipo_recordatorio, text, numeric) to authenticated;
grant execute on function public.undo_reminder_sent(uuid, public.tipo_recordatorio, text, numeric) to authenticated;
grant execute on function public.marcar_liquidacion_pagada(uuid, date) to authenticated;
-- Admin y sistema (cron / servidor de la app)
grant execute on function public.generate_charges(date, text, numeric) to authenticated, service_role;
-- Admin, sistema y agentes
grant execute on function public.create_incident(uuid, text, public.prioridad, text[], text, numeric) to authenticated, service_role, agent;
-- Solo sistema
grant execute on function public.actualizar_estados_cargos() to service_role;

commit;
