-- =============================================================================
-- Anzu Rentas · TODAS las migraciones en un solo archivo (generado; no editar a mano).
-- Pégalo completo en Supabase → SQL Editor y ejecútalo UNA sola vez en un proyecto vacío.
-- Va dentro de una transacción: si algo falla, no se aplica nada y puedes corregir y reintentar.
-- NO incluye datos de demostración (seed): en producción no se debe ejecutar.
-- Regenerar: node scripts/generar-sql.mjs
-- =============================================================================
begin;

-- ---------------------------------------------------------------------------
-- 20260101000001_schema.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000002_rls.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000003_storage.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000004_sync_estado_unidad.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000005_cobranza_reglas.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000006_liquidaciones.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000007_storage_propietario.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000008_service_role.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20260101000009_datos_pago.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Anzu Rentas · Migración 9 · Datos de pago para los recordatorios
-- Texto libre (banco, CLABE, beneficiario…) que se agrega al mensaje de WhatsApp de cobranza.
-- Es repetible (if not exists): puedes ejecutarla sola en una base que ya tenía las migraciones 1–8.
-- Se edita en /admin/configuracion. No es secreto: son datos de depósito que ya se comparten con el inquilino.
-- =============================================================================
alter table public.configuracion
  add column if not exists datos_pago text check (datos_pago is null or length(datos_pago) <= 500);

commit;
