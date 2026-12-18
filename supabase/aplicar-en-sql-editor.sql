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

-- ---------------------------------------------------------------------------
-- 20260101000014_rieles_de_cobro.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 14 · Fase 2: rieles de cobro (CLABE por contrato, webhook de pagos, comprobantes por verificar)
--
--  · contratos.clabe_referencia: CLABE única por contrato (18 dígitos con dígito verificador). Solo se asigna con assign_clabe().
--  · receive_payment_webhook(): concilia un depósito por CLABE. Idempotente por referencia del proveedor.
--      - conciliado / parcial: crea pagos (FIFO sobre los cargos abiertos del contrato); el estado del cargo lo calcula el trigger.
--      - sin match o excedente: NO inventa un pago; crea un pendiente de conciliación visible en Cobranza.
--  · mark_charge_paid(): aplica un depósito a UN cargo (topa en el saldo; el excedente queda como pendiente).
--  · Comprobantes: submit_payment_proof → «por verificar» (tabla pagos_pendientes, el cargo no cambia) →
--    confirm_payment_proof (crea el pago; queda en action_log quién confirmó) / reject_payment_proof.
--
-- Todo el dinero se mueve en funciones (mismas reglas de la migración 13). Las tablas nuevas solo las lee el admin.
-- =============================================================================

-- ---------- Acciones nuevas y sus minutos ----------
insert into public.action_minutes (action_type, minutes) values
  ('clabe_assigned', 2), ('payment_unmatched', 0), ('payment_proof_submitted', 2), ('payment_proof_confirmed', 2),
  ('payment_proof_rejected', 1), ('pending_payment_assigned', 2), ('pending_payment_discarded', 1);

-- ---------- CLABE ----------
-- Dígito verificador CLABE: pesos 3,7,1 repetidos sobre los 17 primeros dígitos.
create function public.calcular_digito_clabe(p_17 text) returns integer
language plpgsql immutable set search_path = '' as $$
declare v_suma integer := 0; i integer;
begin
  if p_17 !~ '^[0-9]{17}$' then return null; end if;
  for i in 1..17 loop
    v_suma := v_suma + ((substr(p_17, i, 1)::integer * (array[3, 7, 1])[((i - 1) % 3) + 1]) % 10);
  end loop;
  return (10 - (v_suma % 10)) % 10;
end $$;

create function public.clabe_valida(p_clabe text) returns boolean
language sql immutable set search_path = '' as $$
  select p_clabe ~ '^[0-9]{18}$' and public.calcular_digito_clabe(left(p_clabe, 17)) = right(p_clabe, 1)::integer
$$;
revoke all on function public.calcular_digito_clabe(text) from public, anon, authenticated, service_role, agent;
revoke all on function public.clabe_valida(text) from public, anon, authenticated, service_role, agent;

alter table public.contratos
  add column clabe_referencia text,
  add column clabe_proveedor  text,
  add constraint contratos_clabe_valida check (clabe_referencia is null or public.clabe_valida(clabe_referencia));
create unique index contratos_clabe_uniq on public.contratos (clabe_referencia) where clabe_referencia is not null;

-- La CLABE solo cambia con assign_clabe(): el trigger lo exige aunque alguien escriba directo en contratos.
create function public.trg_contratos_clabe() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('anzu.asignando_clabe', true), '') <> 'on' then
    if tg_op = 'INSERT' and (new.clabe_referencia is not null or new.clabe_proveedor is not null) then
      raise exception 'La CLABE solo se asigna con assign_clabe()' using errcode = 'P0001';
    elsif tg_op = 'UPDATE' and (new.clabe_referencia is distinct from old.clabe_referencia or new.clabe_proveedor is distinct from old.clabe_proveedor) then
      raise exception 'La CLABE solo se asigna con assign_clabe()' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger trg_contratos_clabe before insert or update on public.contratos
  for each row execute function public.trg_contratos_clabe();
revoke all on function public.trg_contratos_clabe() from public, anon, authenticated, service_role, agent;

-- ---------- Pagos: trazabilidad del origen ----------
alter table public.pagos
  add column referencia text check (referencia is null or length(referencia) between 1 and 120),
  add column origen     text not null default 'manual' check (origen in ('manual', 'webhook', 'comprobante', 'conciliacion'));
create unique index pagos_webhook_ref_uniq on public.pagos (cargo_id, referencia) where origen = 'webhook' and referencia is not null;

-- ---------- Eventos del proveedor (idempotencia del webhook) ----------
create table public.eventos_pago (
  id         uuid primary key default gen_random_uuid(),
  referencia text not null unique check (length(referencia) between 1 and 120),
  clabe      text not null,
  monto      numeric(12,2) not null check (monto > 0),
  resultado  jsonb,
  payload    jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

-- ---------- Pendientes: conciliación y comprobantes por verificar ----------
create table public.pagos_pendientes (
  id               uuid primary key default gen_random_uuid(),
  tipo             text not null check (tipo in ('sin_match', 'excedente', 'comprobante')),
  estado           text not null default 'pendiente' check (estado in ('pendiente', 'confirmado', 'rechazado', 'asignado', 'descartado')),
  contrato_id      uuid references public.contratos (id),
  cargo_id         uuid references public.cargos (id),
  clabe            text,
  monto            numeric(12,2) not null check (monto > 0),
  fecha            date not null default public.hoy_mx(),
  metodo           public.metodo_pago not null default 'spei',
  referencia       text,
  comprobante_path text,                      -- bucket 'comprobantes': {unidad_id}/pagos/…
  nota             text check (nota is null or length(nota) <= 500),
  motivo           text check (motivo is null or length(motivo) <= 500),   -- por qué se rechazó / descartó
  pago_id          uuid references public.pagos (id) on delete set null,
  creado_por       text not null,
  resuelto_por     text,
  resuelto_en      timestamptz,
  created_at       timestamptz not null default now(),
  check (tipo <> 'comprobante' or (cargo_id is not null and comprobante_path is not null)),
  check ((estado = 'pendiente') = (resuelto_en is null))
);
create index pagos_pendientes_estado_idx on public.pagos_pendientes (estado, created_at desc);
create index pagos_pendientes_cargo_idx  on public.pagos_pendientes (cargo_id) where cargo_id is not null;

alter table public.eventos_pago     enable row level security;
alter table public.pagos_pendientes enable row level security;
create policy admin_lee on public.eventos_pago     for select to authenticated using ((select public.is_admin()));
create policy admin_lee on public.pagos_pendientes for select to authenticated using ((select public.is_admin()));
revoke all on public.eventos_pago, public.pagos_pendientes from anon, authenticated, service_role;
grant select on public.eventos_pago, public.pagos_pendientes to authenticated;

-- ---------- Núcleo interno: aplicar un pago a un cargo ----------
-- Topa en el saldo. Devuelve el pago creado (null si no había saldo) y lo aplicado.
create function public.aplicar_pago_interno(
  p_cargo_id uuid, p_monto numeric, p_fecha date, p_metodo public.metodo_pago,
  p_referencia text, p_origen text, p_comprobante_path text,
  p_actor_tipo public.actor_tipo, p_actor_id text, p_minutes numeric,
  out pago_id uuid, out aplicado numeric, out saldo_restante numeric
) language plpgsql security definer set search_path = '' as $$
declare c record; v_saldo numeric;
begin
  select ca.id, ca.monto, co.id as contrato_id, co.unidad_id into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id
   where ca.id = p_cargo_id for update of ca;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  select c.monto - coalesce(sum(monto), 0) into v_saldo from public.pagos where cargo_id = p_cargo_id;
  aplicado := least(p_monto, greatest(v_saldo, 0));
  saldo_restante := v_saldo - aplicado;
  if aplicado <= 0 then pago_id := null; aplicado := 0; return; end if;
  insert into public.pagos (cargo_id, monto, fecha, metodo, comprobante_path, registrado_por, referencia, origen)
  values (p_cargo_id, aplicado, p_fecha, p_metodo, p_comprobante_path, public.actor_uuid(p_actor_id), p_referencia, p_origen)
  returning id into pago_id;
  perform public.log_action('payment_registered', p_actor_tipo, p_actor_id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('pago_id', pago_id, 'cargo_id', p_cargo_id, 'monto', aplicado, 'fecha', p_fecha, 'metodo', p_metodo,
                       'origen', p_origen, 'referencia', p_referencia, 'con_comprobante', p_comprobante_path is not null));
end $$;
revoke all on function public.aplicar_pago_interno(uuid, numeric, date, public.metodo_pago, text, text, text, public.actor_tipo, text, numeric) from public, anon, authenticated, service_role, agent;

-- ---------- Asignar CLABE ----------
create function public.assign_clabe(p_contrato_id uuid, p_clabe text, p_proveedor text default 'mock', p_actor_id text default null, p_minutes numeric default null)
returns text language plpgsql security definer set search_path = '' as $$
declare a record; c record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, estado, clabe_referencia into c from public.contratos where id = p_contrato_id for update;
  if not found then raise exception 'El contrato no existe' using errcode = 'P0001'; end if;
  if c.estado not in ('borrador', 'activo') then raise exception 'Solo los contratos en borrador o activos reciben CLABE' using errcode = 'P0001'; end if;
  if not public.clabe_valida(p_clabe) then raise exception 'La CLABE no es válida (18 dígitos con dígito verificador correcto)' using errcode = 'P0001'; end if;
  if c.clabe_referencia = p_clabe then return p_clabe; end if;                  -- idempotente
  if c.clabe_referencia is not null then raise exception 'El contrato ya tiene una CLABE asignada' using errcode = 'P0001'; end if;
  if exists (select 1 from public.contratos where clabe_referencia = p_clabe) then
    raise exception 'Esa CLABE ya está asignada a otro contrato' using errcode = 'P0001';
  end if;
  perform set_config('anzu.asignando_clabe', 'on', true);
  update public.contratos set clabe_referencia = p_clabe, clabe_proveedor = coalesce(nullif(btrim(p_proveedor), ''), 'mock') where id = p_contrato_id;
  perform set_config('anzu.asignando_clabe', 'off', true);
  perform public.log_action('clabe_assigned', a.tipo, a.id, c.unidad_id, p_contrato_id, p_minutes, null,
    jsonb_build_object('clabe', p_clabe, 'proveedor', coalesce(nullif(btrim(p_proveedor), ''), 'mock')));
  return p_clabe;
end $$;

-- ---------- Un depósito aplicado a UN cargo ----------
create function public.mark_charge_paid(
  p_cargo_id uuid, p_monto numeric, p_referencia text, p_metodo public.metodo_pago default 'spei',
  p_fecha date default null, p_actor_id text default null, p_minutes numeric default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; r record; c record; v_fecha date := coalesce(p_fecha, public.hoy_mx()); v_exc numeric; v_pend uuid; v_estado text;
begin
  select * into a from public.contexto_actor(coalesce(p_actor_id, 'mark_charge_paid'), false);
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(p_referencia, '')), '') is null then raise exception 'La referencia es obligatoria' using errcode = 'P0001'; end if;
  if v_fecha > public.hoy_mx() then raise exception 'La fecha del pago no puede ser futura' using errcode = 'P0001'; end if;
  select ca.id, ca.contrato_id, co.unidad_id, co.clabe_referencia into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  -- Idempotente: la misma referencia sobre el mismo cargo no duplica el pago.
  select id into v_pend from public.pagos where cargo_id = p_cargo_id and referencia = p_referencia and origen = 'webhook';
  if found then return jsonb_build_object('duplicado', true, 'pago_id', v_pend); end if;

  select * into r from public.aplicar_pago_interno(p_cargo_id, p_monto, v_fecha, p_metodo, p_referencia, 'webhook', null, a.tipo, a.id, p_minutes);
  v_exc := p_monto - r.aplicado;
  if v_exc > 0 then
    insert into public.pagos_pendientes (tipo, contrato_id, cargo_id, clabe, monto, fecha, metodo, referencia, nota, creado_por)
    values ('excedente', c.contrato_id, null, c.clabe_referencia, v_exc, v_fecha, p_metodo, p_referencia, 'Excedente sobre el saldo del cargo', a.id)
    returning id into v_pend;
    perform public.log_action('payment_unmatched', a.tipo, a.id, c.unidad_id, c.contrato_id, 0, null,
      jsonb_build_object('pendiente_id', v_pend, 'tipo', 'excedente', 'monto', v_exc, 'referencia', p_referencia));
  end if;
  v_estado := case when v_exc > 0 then 'excedente' when r.saldo_restante > 0 then 'parcial' else 'conciliado' end;
  return jsonb_build_object('resultado', v_estado, 'pago_id', r.pago_id, 'aplicado', r.aplicado, 'excedente', v_exc, 'saldo_restante', r.saldo_restante);
end $$;

-- ---------- Webhook del proveedor: concilia por CLABE ----------
create function public.receive_payment_webhook(
  p_clabe text, p_monto numeric, p_referencia text, p_metodo public.metodo_pago default 'spei',
  p_fecha date default null, p_payload jsonb default '{}'::jsonb, p_actor_id text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a record; c record; k record; r record;
  v_fecha date := coalesce(p_fecha, public.hoy_mx());
  v_ev uuid; v_prev jsonb; v_rest numeric := p_monto; v_res jsonb; v_estado text; v_pagos uuid[] := '{}'; v_pend uuid; v_ult_saldo numeric := 0;
begin
  select * into a from public.contexto_actor(coalesce(p_actor_id, 'webhook'), false);
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(p_referencia, '')), '') is null then raise exception 'La referencia es obligatoria' using errcode = 'P0001'; end if;
  if p_clabe is null or p_clabe !~ '^[0-9]{18}$' then raise exception 'La CLABE debe tener 18 dígitos' using errcode = 'P0001'; end if;
  if v_fecha > public.hoy_mx() then raise exception 'La fecha del pago no puede ser futura' using errcode = 'P0001'; end if;
  if jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object' then raise exception 'El payload debe ser un objeto JSON' using errcode = 'P0001'; end if;

  insert into public.eventos_pago (referencia, clabe, monto, payload) values (p_referencia, p_clabe, p_monto, coalesce(p_payload, '{}'::jsonb))
  on conflict (referencia) do nothing returning id into v_ev;
  if v_ev is null then                                         -- ya lo procesamos: misma respuesta, sin duplicar nada
    select resultado into v_prev from public.eventos_pago where referencia = p_referencia;
    return coalesce(v_prev, '{}'::jsonb) || jsonb_build_object('duplicado', true);
  end if;

  select co.id, co.unidad_id into c from public.contratos co where co.clabe_referencia = p_clabe and co.estado = 'activo' for update;
  if not found then
    insert into public.pagos_pendientes (tipo, clabe, monto, fecha, metodo, referencia, nota, creado_por)
    values ('sin_match', p_clabe, p_monto, v_fecha, p_metodo, p_referencia, 'No hay un contrato activo con esa CLABE', a.id) returning id into v_pend;
    perform public.log_action('payment_unmatched', a.tipo, a.id, null, null, 0, null,
      jsonb_build_object('pendiente_id', v_pend, 'tipo', 'sin_match', 'clabe', p_clabe, 'monto', p_monto, 'referencia', p_referencia));
    v_res := jsonb_build_object('resultado', 'sin_match', 'pendiente_id', v_pend, 'aplicado', 0, 'excedente', p_monto);
    update public.eventos_pago set resultado = v_res where id = v_ev;
    return v_res;
  end if;

  -- FIFO: primero el cargo más antiguo con saldo.
  for k in
    select ca.id from public.cargos ca
     where ca.contrato_id = c.id and ca.estado <> 'pagado'
     order by ca.vence, ca.periodo for update of ca
  loop
    exit when v_rest <= 0;
    select * into r from public.aplicar_pago_interno(k.id, v_rest, v_fecha, p_metodo, p_referencia, 'webhook', null, a.tipo, a.id, null);
    if r.pago_id is not null then v_pagos := v_pagos || r.pago_id; v_rest := v_rest - r.aplicado; v_ult_saldo := r.saldo_restante; end if;
  end loop;

  if v_rest > 0 then
    insert into public.pagos_pendientes (tipo, contrato_id, clabe, monto, fecha, metodo, referencia, nota, creado_por)
    values ('excedente', c.id, p_clabe, v_rest, v_fecha, p_metodo, p_referencia,
            case when cardinality(v_pagos) = 0 then 'El contrato no tiene cargos con saldo' else 'Excedente sobre los cargos abiertos' end, a.id)
    returning id into v_pend;
    perform public.log_action('payment_unmatched', a.tipo, a.id, c.unidad_id, c.id, 0, null,
      jsonb_build_object('pendiente_id', v_pend, 'tipo', 'excedente', 'monto', v_rest, 'referencia', p_referencia));
  end if;
  v_estado := case when v_rest > 0 then 'excedente' when v_ult_saldo > 0 then 'parcial' else 'conciliado' end;
  v_res := jsonb_build_object('resultado', v_estado, 'pagos', to_jsonb(v_pagos), 'aplicado', p_monto - v_rest, 'excedente', v_rest, 'pendiente_id', v_pend);
  update public.eventos_pago set resultado = v_res where id = v_ev;
  return v_res;
end $$;

-- ---------- Comprobantes por verificar ----------
create function public.submit_payment_proof(
  p_cargo_id uuid, p_monto numeric, p_fecha date, p_metodo public.metodo_pago, p_comprobante_path text,
  p_nota text default null, p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; c record; v_id uuid; v_saldo numeric;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select ca.id, ca.monto, co.id as contrato_id, co.unidad_id, co.clabe_referencia into c
    from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del pago no puede ser futura' using errcode = 'P0001'; end if;
  if p_comprobante_path is null or btrim(p_comprobante_path) = '' then raise exception 'Adjunta el comprobante' using errcode = 'P0001'; end if;
  select c.monto - coalesce(sum(monto), 0) into v_saldo from public.pagos where cargo_id = p_cargo_id;
  if p_monto > v_saldo then raise exception 'El comprobante excede el saldo del cargo (saldo: %)', v_saldo using errcode = 'P0001'; end if;
  insert into public.pagos_pendientes (tipo, contrato_id, cargo_id, clabe, monto, fecha, metodo, comprobante_path, nota, creado_por)
  values ('comprobante', c.contrato_id, p_cargo_id, c.clabe_referencia, p_monto, p_fecha, p_metodo, p_comprobante_path, nullif(btrim(p_nota), ''), a.id)
  returning id into v_id;
  perform public.log_action('payment_proof_submitted', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('pendiente_id', v_id, 'cargo_id', p_cargo_id, 'monto', p_monto, 'metodo', p_metodo));
  return v_id;
end $$;

-- Confirmar / rechazar / asignar / descartar son decisiones de una PERSONA: un agente o el sistema no pueden tomarlas.
create function public.confirm_payment_proof(p_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; p record; r record; v_unidad uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede confirmar un comprobante' using errcode = '42501'; end if;
  select * into p from public.pagos_pendientes where id = p_id for update;
  if not found or p.tipo <> 'comprobante' then raise exception 'El comprobante no existe' using errcode = 'P0001'; end if;
  if p.estado <> 'pendiente' then raise exception 'Este comprobante ya fue resuelto' using errcode = 'P0001'; end if;
  select * into r from public.aplicar_pago_interno(p.cargo_id, p.monto, p.fecha, p.metodo, p.referencia, 'comprobante', p.comprobante_path, a.tipo, a.id, p_minutes);
  if r.pago_id is null or r.aplicado < p.monto then
    raise exception 'El cargo ya no tiene saldo suficiente para este comprobante (saldo: %). Recházalo o ajusta el cargo.', r.aplicado + r.saldo_restante using errcode = 'P0001';
  end if;
  update public.pagos_pendientes set estado = 'confirmado', pago_id = r.pago_id, resuelto_por = a.id, resuelto_en = now() where id = p_id;
  select unidad_id into v_unidad from public.contratos where id = p.contrato_id;
  perform public.log_action('payment_proof_confirmed', a.tipo, a.id, v_unidad, p.contrato_id, p_minutes, a.id,
    jsonb_build_object('pendiente_id', p_id, 'pago_id', r.pago_id, 'cargo_id', p.cargo_id, 'monto', p.monto));
  return r.pago_id;
end $$;

create function public.reject_payment_proof(p_id uuid, p_motivo text, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; p record; v_unidad uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede rechazar un comprobante' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Indica el motivo del rechazo' using errcode = 'P0001'; end if;
  select * into p from public.pagos_pendientes where id = p_id for update;
  if not found or p.tipo <> 'comprobante' then raise exception 'El comprobante no existe' using errcode = 'P0001'; end if;
  if p.estado <> 'pendiente' then raise exception 'Este comprobante ya fue resuelto' using errcode = 'P0001'; end if;
  update public.pagos_pendientes set estado = 'rechazado', motivo = left(btrim(p_motivo), 500), resuelto_por = a.id, resuelto_en = now() where id = p_id;
  select unidad_id into v_unidad from public.contratos where id = p.contrato_id;
  perform public.log_action('payment_proof_rejected', a.tipo, a.id, v_unidad, p.contrato_id, p_minutes, a.id,
    jsonb_build_object('pendiente_id', p_id, 'cargo_id', p.cargo_id, 'monto', p.monto, 'motivo', left(btrim(p_motivo), 500)));
end $$;

-- ---------- Conciliación manual de pendientes (sin match / excedente) ----------
create function public.assign_pending_payment(p_id uuid, p_cargo_id uuid, p_actor_id text default null, p_minutes numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; p record; r record; c record; v_resto numeric;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede conciliar un pago' using errcode = '42501'; end if;
  select * into p from public.pagos_pendientes where id = p_id for update;
  if not found or p.tipo not in ('sin_match', 'excedente') then raise exception 'El pago pendiente no existe' using errcode = 'P0001'; end if;
  if p.estado <> 'pendiente' then raise exception 'Este pago ya fue resuelto' using errcode = 'P0001'; end if;
  select ca.id, co.id as contrato_id, co.unidad_id into c from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
  if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  select * into r from public.aplicar_pago_interno(p_cargo_id, p.monto, p.fecha, p.metodo, p.referencia, 'conciliacion', null, a.tipo, a.id, p_minutes);
  if r.pago_id is null then raise exception 'Ese cargo no tiene saldo pendiente' using errcode = 'P0001'; end if;
  v_resto := p.monto - r.aplicado;
  if v_resto > 0 then      -- aplicó una parte: el resto sigue pendiente de conciliar
    update public.pagos_pendientes set monto = v_resto, tipo = 'excedente' where id = p_id;
  else
    update public.pagos_pendientes set estado = 'asignado', cargo_id = p_cargo_id, contrato_id = c.contrato_id, pago_id = r.pago_id, resuelto_por = a.id, resuelto_en = now() where id = p_id;
  end if;
  perform public.log_action('pending_payment_assigned', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, a.id,
    jsonb_build_object('pendiente_id', p_id, 'cargo_id', p_cargo_id, 'pago_id', r.pago_id, 'aplicado', r.aplicado, 'resto', v_resto));
  return jsonb_build_object('pago_id', r.pago_id, 'aplicado', r.aplicado, 'resto', v_resto);
end $$;

create function public.discard_pending_payment(p_id uuid, p_motivo text, p_actor_id text default null, p_minutes numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a record; p record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede descartar un pago' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Indica el motivo (por ejemplo, «devuelto al ordenante»)' using errcode = 'P0001'; end if;
  select * into p from public.pagos_pendientes where id = p_id for update;
  if not found or p.tipo not in ('sin_match', 'excedente') then raise exception 'El pago pendiente no existe' using errcode = 'P0001'; end if;
  if p.estado <> 'pendiente' then raise exception 'Este pago ya fue resuelto' using errcode = 'P0001'; end if;
  update public.pagos_pendientes set estado = 'descartado', motivo = left(btrim(p_motivo), 500), resuelto_por = a.id, resuelto_en = now() where id = p_id;
  perform public.log_action('pending_payment_discarded', a.tipo, a.id, null, p.contrato_id, p_minutes, a.id,
    jsonb_build_object('pendiente_id', p_id, 'monto', p.monto, 'motivo', left(btrim(p_motivo), 500)));
end $$;

-- ---------- Un cargo con comprobante pendiente no se puede eliminar (misma función de la migración 13 + esta regla) ----------
create or replace function public.delete_charge(p_cargo_id uuid, p_actor_id text default null, p_minutes numeric default null)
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
  if exists (select 1 from public.pagos_pendientes where cargo_id = p_cargo_id) then
    raise exception 'Este cargo tiene comprobantes registrados y no se puede eliminar.' using errcode = 'P0001';
  end if;
  delete from public.recordatorios_log where cargo_id = p_cargo_id; -- solo marcas de «enviado»
  delete from public.cargos where id = p_cargo_id;
  perform public.log_action('charge_deleted', a.tipo, a.id, c.unidad_id, c.contrato_id, p_minutes, null,
    jsonb_build_object('cargo_id', p_cargo_id, 'periodo', c.periodo, 'monto', c.monto));
end $$;

-- ---------- Privilegios ----------
revoke all on function public.assign_clabe(uuid, text, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.mark_charge_paid(uuid, numeric, text, public.metodo_pago, date, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.receive_payment_webhook(text, numeric, text, public.metodo_pago, date, jsonb, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.submit_payment_proof(uuid, numeric, date, public.metodo_pago, text, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.confirm_payment_proof(uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.reject_payment_proof(uuid, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.assign_pending_payment(uuid, uuid, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.discard_pending_payment(uuid, text, text, numeric) from public, anon, authenticated, service_role, agent;

-- Admin y sistema (el endpoint del webhook usa la service role en el servidor)
grant execute on function public.assign_clabe(uuid, text, text, text, numeric) to authenticated, service_role;
grant execute on function public.mark_charge_paid(uuid, numeric, text, public.metodo_pago, date, text, numeric) to authenticated, service_role;
grant execute on function public.receive_payment_webhook(text, numeric, text, public.metodo_pago, date, jsonb, text) to authenticated, service_role;
-- Solo personas administradoras
grant execute on function public.submit_payment_proof(uuid, numeric, date, public.metodo_pago, text, text, text, numeric) to authenticated;
grant execute on function public.confirm_payment_proof(uuid, text, numeric) to authenticated;
grant execute on function public.reject_payment_proof(uuid, text, text, numeric) to authenticated;
grant execute on function public.assign_pending_payment(uuid, uuid, text, numeric) to authenticated;
grant execute on function public.discard_pending_payment(uuid, text, text, numeric) to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000015_liquidacion_y_aprobaciones.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 15 · Fase 3: liquidación del día 20 y aprobación de gastos por el propietario
--
--  · generate_settlement(): el cálculo de la liquidación pasa a Postgres (reutilizable desde n8n con el rol agent).
--    Reemplaza a save_settlement_draft() (temporal de la Fase 1).
--  · marcar_liquidacion_pagada(): ahora registra fecha, monto transferido y referencia.
--  · Gastos con monto > umbral (configuracion.umbral_aprobacion_gasto, 2,000 por defecto) que se cobran al propietario
--    quedan en 'pendiente_aprobacion_propietario' y NO entran a la liquidación hasta que el propietario los apruebe.
--    El propietario decide con un enlace de un solo uso, sin iniciar sesión: request_expense_approval() → token,
--    decide_expense_approval() (solo la app en el servidor, con service_role). La decisión queda en action_log.
-- =============================================================================

-- ---------- Configuración ----------
alter table public.configuracion
  add column umbral_aprobacion_gasto numeric(12,2) not null default 2000 check (umbral_aprobacion_gasto >= 0),
  add column dia_liquidacion         smallint      not null default 20   check (dia_liquidacion between 1 and 28);

insert into public.action_minutes (action_type, minutes) values
  ('expense_approval_requested', 2), ('expense_approved', 1), ('expense_rejected', 1);

-- ---------- Liquidaciones: datos del pago ----------
alter table public.liquidaciones
  add column monto_transferido numeric(12,2) check (monto_transferido is null or monto_transferido >= 0),
  add column referencia_pago   text          check (referencia_pago is null or length(referencia_pago) between 1 and 120);

-- ---------- Gastos: aprobación ----------
alter table public.gastos
  add column aprobacion      text not null default 'no_requerida'
    check (aprobacion in ('no_requerida', 'pendiente_aprobacion_propietario', 'aprobado', 'rechazado')),
  add column aprobacion_por  text,
  add column aprobacion_en   timestamptz,
  add column aprobacion_nota text check (aprobacion_nota is null or length(aprobacion_nota) <= 500);
create index gastos_aprobacion_idx on public.gastos (aprobacion) where aprobacion = 'pendiente_aprobacion_propietario';

-- La vista sigue mostrando todos los gastos (el portal los ve); la liquidación solo cuenta los no pendientes ni rechazados.
create or replace view public.v_gastos_liquidables with (security_invoker = true) as
select g.id as gasto_id, g.fecha, g.concepto, g.categoria, g.monto, g.proveedor, g.comprobante_path,
       g.cobrar_a_propietario, g.liquidacion_id,
       pr.propietario_id, pr.nombre as propiedad, u.identificador as unidad, u.id as unidad_id,
       g.aprobacion
  from public.gastos g
  join public.unidades u     on u.id = g.unidad_id
  join public.propiedades pr on pr.id = u.propiedad_id;

-- ---------- Enlaces de aprobación (un solo uso) ----------
create table public.aprobaciones_gasto (
  id         uuid primary key default gen_random_uuid(),
  gasto_id   uuid not null references public.gastos (id) on delete cascade,
  token_hash text not null unique,                       -- SHA-256 del token; el token en claro no se guarda
  expira_en  timestamptz not null,
  usada_en   timestamptz,
  decision   text check (decision in ('aprobado', 'rechazado', 'reemplazado')),
  creada_por text not null,
  created_at timestamptz not null default now(),
  check ((usada_en is null) = (decision is null))
);
create index aprobaciones_gasto_gasto_idx on public.aprobaciones_gasto (gasto_id);
alter table public.aprobaciones_gasto enable row level security;
create policy admin_lee on public.aprobaciones_gasto for select to authenticated using ((select public.is_admin()));
revoke all on public.aprobaciones_gasto from anon, authenticated, service_role;
grant select on public.aprobaciones_gasto to authenticated;

-- ---------- Gastos: registrar / editar con la regla de aprobación ----------
create or replace function public.register_expense(
  p_unidad_id uuid, p_concepto text, p_categoria public.categoria_gasto, p_monto numeric, p_fecha date,
  p_proveedor text default null, p_cobrar boolean default true, p_comprobante_path text default null,
  p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; v_id uuid; v_umbral numeric; v_aprob text;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if not exists (select 1 from public.unidades where id = p_unidad_id) then raise exception 'La unidad no existe' using errcode = 'P0001'; end if;
  if p_concepto is null or btrim(p_concepto) = '' then raise exception 'Describe el gasto' using errcode = 'P0001'; end if;
  if p_categoria is null then raise exception 'Selecciona la categoría' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del gasto no puede ser futura' using errcode = 'P0001'; end if;

  select umbral_aprobacion_gasto into v_umbral from public.configuracion where id = 1;
  v_aprob := case when coalesce(p_cobrar, true) and p_monto > v_umbral then 'pendiente_aprobacion_propietario' else 'no_requerida' end;

  insert into public.gastos (unidad_id, concepto, categoria, monto, fecha, proveedor, cobrar_a_propietario, comprobante_path, registrado_por, aprobacion)
  values (p_unidad_id, btrim(p_concepto), p_categoria, p_monto, p_fecha, nullif(btrim(coalesce(p_proveedor, '')), ''),
          coalesce(p_cobrar, true), p_comprobante_path, public.actor_uuid(a.id), v_aprob)
  returning id into v_id;

  perform public.log_action('expense_registered', a.tipo, a.id, p_unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', v_id, 'monto', p_monto, 'categoria', p_categoria, 'cobrar_a_propietario', coalesce(p_cobrar, true),
                       'con_comprobante', p_comprobante_path is not null, 'aprobacion', v_aprob));
  return v_id;
end $$;

create or replace function public.update_expense(
  p_gasto_id uuid, p_concepto text, p_categoria public.categoria_gasto, p_monto numeric, p_fecha date,
  p_proveedor text default null, p_cobrar boolean default true, p_comprobante_path text default null,
  p_actor_id text default null, p_minutes numeric default null
) returns void language plpgsql security definer set search_path = '' as $$
declare a record; g record; v_umbral numeric; v_req boolean; v_aprob text;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  select id, unidad_id, monto, concepto, cobrar_a_propietario, aprobacion into g from public.gastos where id = p_gasto_id for update;
  if not found then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  if p_concepto is null or btrim(p_concepto) = '' then raise exception 'Describe el gasto' using errcode = 'P0001'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor a 0' using errcode = 'P0001'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then raise exception 'La fecha del gasto no puede ser futura' using errcode = 'P0001'; end if;

  select umbral_aprobacion_gasto into v_umbral from public.configuracion where id = 1;
  v_req := coalesce(p_cobrar, true) and p_monto > v_umbral;
  v_aprob := case
    when not v_req then 'no_requerida'
    -- una aprobación solo vale para lo que el propietario vio: si cambia el monto o se vuelve a cobrar, hay que pedirla de nuevo
    when g.aprobacion = 'aprobado' and g.monto = p_monto and g.cobrar_a_propietario then 'aprobado'
    when g.aprobacion = 'pendiente_aprobacion_propietario' and g.monto = p_monto then 'pendiente_aprobacion_propietario'
    else 'pendiente_aprobacion_propietario' end;
  if v_aprob <> g.aprobacion or (g.aprobacion = 'pendiente_aprobacion_propietario' and g.monto <> p_monto) then
    update public.aprobaciones_gasto set usada_en = now(), decision = 'reemplazado' where gasto_id = p_gasto_id and usada_en is null;
  end if;

  update public.gastos  -- bloquear_si_liquidado impide editar gastos de una liquidación pagada
     set concepto = btrim(p_concepto), categoria = p_categoria, monto = p_monto, fecha = p_fecha,
         proveedor = nullif(btrim(coalesce(p_proveedor, '')), ''), cobrar_a_propietario = coalesce(p_cobrar, true),
         comprobante_path = coalesce(p_comprobante_path, comprobante_path),
         aprobacion = v_aprob,
         aprobacion_por = case when v_aprob = g.aprobacion then aprobacion_por end,
         aprobacion_en = case when v_aprob = g.aprobacion then aprobacion_en end,
         aprobacion_nota = case when v_aprob = g.aprobacion then aprobacion_nota end
   where id = p_gasto_id;
  perform public.log_action('expense_updated', a.tipo, a.id, g.unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', p_gasto_id, 'monto_antes', g.monto, 'monto_despues', p_monto, 'aprobacion', v_aprob));
end $$;

-- ---------- Enlace de aprobación ----------
create function public.request_expense_approval(p_gasto_id uuid, p_dias integer default 7, p_actor_id text default null, p_minutes numeric default null)
returns text language plpgsql security definer set search_path = '' as $$
declare a record; g record; v_token text; v_unidad uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if p_dias is null or p_dias not between 1 and 30 then raise exception 'La vigencia del enlace debe ser de 1 a 30 días' using errcode = 'P0001'; end if;
  select id, unidad_id, monto, aprobacion, liquidacion_id into g from public.gastos where id = p_gasto_id for update;
  if not found then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  if g.aprobacion <> 'pendiente_aprobacion_propietario' then raise exception 'Este gasto no está pendiente de aprobación' using errcode = 'P0001'; end if;
  -- Un solo enlace vigente por gasto: los anteriores dejan de servir.
  update public.aprobaciones_gasto set usada_en = now(), decision = 'reemplazado' where gasto_id = p_gasto_id and usada_en is null;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');   -- 244 bits aleatorios
  insert into public.aprobaciones_gasto (gasto_id, token_hash, expira_en, creada_por)
  values (p_gasto_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + make_interval(days => p_dias), a.id);
  perform public.log_action('expense_approval_requested', a.tipo, a.id, g.unidad_id, null, p_minutes, null,
    jsonb_build_object('gasto_id', p_gasto_id, 'monto', g.monto, 'vigencia_dias', p_dias));
  return v_token;
end $$;

-- Lo que ve el propietario al abrir el enlace (sin sesión). Solo la app en el servidor (service_role).
create function public.get_expense_approval(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t record; g record;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('estado', 'invalida'); end if;
  select * into t from public.aprobaciones_gasto where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then return jsonb_build_object('estado', 'invalida'); end if;
  select ga.concepto, ga.monto, ga.fecha, ga.categoria, ga.proveedor, ga.aprobacion, u.identificador as unidad, pr.nombre as propiedad, po.nombre as propietario
    into g from public.gastos ga join public.unidades u on u.id = ga.unidad_id join public.propiedades pr on pr.id = u.propiedad_id
    join public.propietarios po on po.id = pr.propietario_id where ga.id = t.gasto_id;
  return jsonb_build_object(
    'estado', case when t.usada_en is not null then 'usada' when t.expira_en < now() then 'expirada' else 'valida' end,
    'decision', t.decision, 'expira_en', t.expira_en,
    'gasto', jsonb_build_object('concepto', g.concepto, 'monto', g.monto, 'fecha', g.fecha, 'categoria', g.categoria, 'proveedor', g.proveedor,
                                'propiedad', g.propiedad, 'unidad', g.unidad, 'propietario', g.propietario));
end $$;

create function public.decide_expense_approval(p_token text, p_decision text, p_nota text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare t record; g record; v_prop uuid; v_quien text;
begin
  if p_decision not in ('aprobar', 'rechazar') then raise exception 'Decisión no válida' using errcode = 'P0001'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'El enlace no es válido' using errcode = 'P0001'; end if;
  select * into t from public.aprobaciones_gasto where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if not found then raise exception 'El enlace no es válido' using errcode = 'P0001'; end if;
  if t.usada_en is not null then raise exception 'Este enlace ya se usó' using errcode = 'P0001'; end if;
  if t.expira_en < now() then raise exception 'El enlace venció: pide uno nuevo a tu administrador' using errcode = 'P0001'; end if;
  select ga.id, ga.unidad_id, ga.monto, ga.aprobacion, pr.propietario_id into g
    from public.gastos ga join public.unidades u on u.id = ga.unidad_id join public.propiedades pr on pr.id = u.propiedad_id
   where ga.id = t.gasto_id for update of ga;
  if not found or g.aprobacion <> 'pendiente_aprobacion_propietario' then raise exception 'Este gasto ya no está pendiente de aprobación' using errcode = 'P0001'; end if;
  v_quien := 'owner:' || g.propietario_id::text;
  if p_decision = 'aprobar' then
    update public.gastos set aprobacion = 'aprobado', aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = left(nullif(btrim(coalesce(p_nota, '')), ''), 500) where id = g.id;
  else   -- si el propietario no lo acepta, no se le cobra
    update public.gastos set aprobacion = 'rechazado', cobrar_a_propietario = false, aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = left(nullif(btrim(coalesce(p_nota, '')), ''), 500) where id = g.id;
  end if;
  update public.aprobaciones_gasto set usada_en = now(), decision = case when p_decision = 'aprobar' then 'aprobado' else 'rechazado' end where id = t.id;
  perform public.log_action(case when p_decision = 'aprobar' then 'expense_approved' else 'expense_rejected' end, 'human', v_quien,
    g.unidad_id, null, null, v_quien,
    jsonb_build_object('gasto_id', g.id, 'monto', g.monto, 'nota', left(nullif(btrim(coalesce(p_nota, '')), ''), 500), 'canal', 'enlace'));
  return case when p_decision = 'aprobar' then 'aprobado' else 'rechazado' end;
end $$;

-- ---------- generate_settlement: el cálculo de la liquidación, en Postgres ----------
-- neto = rentas cobradas − comisión − gastos atribuibles + saldo anterior (arrastre de netos negativos).
-- Alcance (base efectivo): todo lo cobrable SIN liquidar con fecha anterior al fin del periodo. Los gastos pendientes de
-- aprobación o rechazados no cuentan; se informan en `gastos_pendientes` y entran a la liquidación siguiente si se aprueban.
create function public.generate_settlement(p_propietario_id uuid, p_periodo date, p_actor_id text default null, p_minutes numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a record; o record; ex record;
  v_fin date; v_cobrado numeric; v_gastos numeric; v_comision numeric; v_prev numeric; v_saldo numeric; v_neto numeric;
  v_abierto date; v_pend_n integer; v_pend_m numeric; v_id uuid; v_nueva boolean;
begin
  select * into a from public.contexto_actor(p_actor_id, true);
  if p_periodo is null or extract(day from p_periodo) <> 1 then raise exception 'El periodo debe ser el primer día del mes' using errcode = 'P0001'; end if;
  if p_periodo > date_trunc('month', public.hoy_mx())::date then raise exception 'No se liquidan meses futuros' using errcode = 'P0001'; end if;
  select id, comision_pct into o from public.propietarios where id = p_propietario_id;
  if not found then raise exception 'El propietario no existe' using errcode = 'P0001'; end if;

  select * into ex from public.liquidaciones where propietario_id = p_propietario_id and periodo = p_periodo for update;
  if found and ex.estado = 'pagada' then raise exception 'La liquidación de ese periodo ya está pagada' using errcode = 'P0001'; end if;
  select min(periodo) into v_abierto from public.liquidaciones where propietario_id = p_propietario_id and estado = 'borrador' and periodo < p_periodo;
  if v_abierto is not null then raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_abierto, 'YYYY-MM') using errcode = 'P0001'; end if;

  v_fin := (p_periodo + interval '1 month')::date;
  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin and cobrar_a_propietario and aprobacion in ('no_requerida', 'aprobado');
  select count(*), coalesce(sum(monto), 0) into v_pend_n, v_pend_m from public.v_gastos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin and cobrar_a_propietario and aprobacion = 'pendiente_aprobacion_propietario';

  select neto into v_prev from public.liquidaciones where propietario_id = p_propietario_id and periodo < p_periodo order by periodo desc limit 1;
  v_saldo := least(coalesce(v_prev, 0), 0);
  v_comision := round(v_cobrado * o.comision_pct / 100, 2);
  v_neto := v_cobrado - v_comision - v_gastos + v_saldo;
  if ex.id is null and v_cobrado = 0 and v_gastos = 0 and v_saldo = 0 then
    raise exception 'No hay movimientos que liquidar en este periodo' using errcode = 'P0001';
  end if;

  v_nueva := ex.id is null;
  insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, saldo_anterior, neto, estado)
  values (p_propietario_id, p_periodo, v_cobrado, o.comision_pct, v_comision, v_gastos, v_saldo, v_neto, 'borrador')
  on conflict (propietario_id, periodo) do update
    set rentas_cobradas = excluded.rentas_cobradas, comision_pct = excluded.comision_pct, comision = excluded.comision,
        gastos = excluded.gastos, saldo_anterior = excluded.saldo_anterior, neto = excluded.neto
  returning id into v_id;

  perform public.log_action('settlement_generated', a.tipo, a.id, null, null, p_minutes, null,
    jsonb_build_object('liquidacion_id', v_id, 'propietario_id', p_propietario_id, 'periodo', p_periodo, 'rentas_cobradas', v_cobrado,
                       'comision', v_comision, 'gastos', v_gastos, 'saldo_anterior', v_saldo, 'neto', v_neto,
                       'gastos_pendientes_aprobacion', v_pend_n, 'creada', v_nueva));
  return jsonb_build_object('id', v_id, 'creada', v_nueva, 'rentas_cobradas', v_cobrado, 'comision_pct', o.comision_pct, 'comision', v_comision,
                            'gastos', v_gastos, 'saldo_anterior', v_saldo, 'neto', v_neto,
                            'gastos_pendientes', v_pend_n, 'gastos_pendientes_monto', v_pend_m);
end $$;

drop function public.save_settlement_draft(uuid, date, numeric, numeric, numeric, numeric, numeric, numeric, text, numeric);

-- ---------- Marcar pagada: fecha, monto transferido y referencia ----------
drop function public.marcar_liquidacion_pagada(uuid, date);
create function public.marcar_liquidacion_pagada(
  p_id uuid, p_fecha date, p_monto_transferido numeric default null, p_referencia text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  a record; l public.liquidaciones; v_fin date; v_cobrado numeric; v_gastos numeric; v_pendiente date;
  v_debe numeric; v_monto numeric; v_ref text := nullif(btrim(coalesce(p_referencia, '')), '');
begin
  select * into a from public.contexto_actor(null, false);

  select * into l from public.liquidaciones where id = p_id for update;
  if not found then raise exception 'La liquidación no existe' using errcode = 'check_violation'; end if;
  if l.estado = 'pagada' then raise exception 'La liquidación ya está pagada' using errcode = 'check_violation'; end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then
    raise exception 'La fecha de pago de la liquidación no puede ser futura' using errcode = 'check_violation';
  end if;

  -- Lo que se dispersó debe coincidir con el neto (un neto negativo no se dispersa: se arrastra).
  v_debe := greatest(l.neto, 0);
  v_monto := coalesce(p_monto_transferido, v_debe);
  if v_monto <> v_debe then
    raise exception 'El monto transferido (%) no coincide con el neto de la liquidación (%)', to_char(v_monto, 'FM999,999,990.00'), to_char(v_debe, 'FM999,999,990.00')
      using errcode = 'check_violation';
  end if;
  if v_debe > 0 and v_ref is null then
    raise exception 'Indica la referencia de la transferencia (clave de rastreo o folio)' using errcode = 'check_violation';
  end if;
  if v_ref is not null and length(v_ref) > 120 then raise exception 'La referencia es demasiado larga (máximo 120 caracteres)' using errcode = 'check_violation'; end if;

  select min(periodo) into v_pendiente from public.liquidaciones
   where propietario_id = l.propietario_id and estado = 'borrador' and periodo < l.periodo;
  if v_pendiente is not null then
    raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_pendiente, 'YYYY-MM') using errcode = 'check_violation';
  end if;

  v_fin := (l.periodo + interval '1 month')::date;
  perform 1 from public.pagos where id in (
    select pago_id from public.v_pagos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null) for update;
  perform 1 from public.gastos where id in (
    select gasto_id from public.v_gastos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario
       and aprobacion in ('no_requerida', 'aprobado')) for update;

  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario
     and aprobacion in ('no_requerida', 'aprobado');

  if v_cobrado <> l.rentas_cobradas or v_gastos <> l.gastos then
    raise exception 'La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada'
      using errcode = 'check_violation';
  end if;

  update public.pagos set liquidacion_id = l.id
   where id in (select pago_id from public.v_pagos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null);
  update public.gastos set liquidacion_id = l.id
   where id in (select gasto_id from public.v_gastos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario
                   and aprobacion in ('no_requerida', 'aprobado'));

  update public.liquidaciones
     set estado = 'pagada', fecha_pago = p_fecha, pagada_por = public.actor_uuid(a.id), monto_transferido = v_monto, referencia_pago = v_ref
   where id = l.id;

  perform public.log_action('settlement_paid', a.tipo, a.id, null, null, null, null,
    jsonb_build_object('liquidacion_id', l.id, 'propietario_id', l.propietario_id, 'periodo', l.periodo,
                       'neto', l.neto, 'fecha_pago', p_fecha, 'monto_transferido', v_monto, 'referencia', v_ref));
end $$;

-- ---------- Privilegios ----------
revoke all on function public.register_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.update_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.request_expense_approval(uuid, integer, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.get_expense_approval(text) from public, anon, authenticated, service_role, agent;
revoke all on function public.decide_expense_approval(text, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.generate_settlement(uuid, date, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.marcar_liquidacion_pagada(uuid, date, numeric, text) from public, anon, authenticated, service_role, agent;

grant execute on function public.register_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) to authenticated;
grant execute on function public.update_expense(uuid, text, public.categoria_gasto, numeric, date, text, boolean, text, text, numeric) to authenticated;
-- Admin y sistema (la app genera el enlace; el servidor lo consume sin sesión)
grant execute on function public.request_expense_approval(uuid, integer, text, numeric) to authenticated;
grant execute on function public.get_expense_approval(text) to service_role;
grant execute on function public.decide_expense_approval(text, text, text) to service_role;
-- Admin, sistema (cron del día 20) y agentes (n8n)
grant execute on function public.generate_settlement(uuid, date, text, numeric) to authenticated, service_role, agent;
grant execute on function public.marcar_liquidacion_pagada(uuid, date, numeric, text) to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000016_cola_de_mensajes.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 16 · Fase 4: cola de mensajes (base para los agentes de WhatsApp)
--
--  · outbound_messages: los agentes (n8n) y el sistema crean BORRADORES; una persona los aprueba y recién entonces
--    se envían. Un agente nunca aprueba (approve_messages es solo para personas).
--  · Estados: borrador → aprobado → enviado | fallido (fallido → aprobado al reintentar); además 'descartado'.
--  · Envío: lo hace la app en el servidor (service_role) con un MessagingProvider. begin_message_send() reserva el
--    mensaje (sin doble envío) y mark_message_sent()/mark_message_failed() cierran el intento.
--  · Funciones para n8n (rol agent): list_overdue_charges(), queue_message(...) y create_incident(...) (Fase 1).
-- =============================================================================

-- Teléfono → formato de wa.me (52 + 10 dígitos para México). null si no sirve. Misma regla que domain/recordatorios.ts.
create function public.normalizar_telefono_wa(p_tel text) returns text
language sql immutable set search_path = '' as $$
  select case
    when d is null then null
    when length(d) = 10 then '52' || d
    when length(d) = 12 and d like '52%' then d
    when length(d) = 13 and d like '521%' then '52' || substr(d, 4)
    when length(d) between 11 and 15 and d not like '52%' then d
    else null end
  from (select nullif(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g'), '') as d) x;
$$;

insert into public.action_minutes (action_type, minutes) values
  ('message_queued', 1), ('message_approved', 0.5), ('message_discarded', 0.5), ('message_sent', 0), ('message_failed', 0), ('message_retry', 0.5);

create table public.outbound_messages (
  id                  uuid primary key default gen_random_uuid(),
  canal               text not null default 'whatsapp' check (canal in ('whatsapp')),
  destinatario        text not null check (destinatario ~ '^[0-9]{10,15}$'),   -- formato wa.me
  destinatario_nombre text check (destinatario_nombre is null or length(destinatario_nombre) <= 120),
  plantilla           text not null check (plantilla ~ '^[a-z][a-z0-9_]{2,39}$'),
  variables           jsonb not null default '{}'::jsonb check (jsonb_typeof(variables) = 'object'),
  cuerpo              text not null check (length(btrim(cuerpo)) between 1 and 4000),
  estado              text not null default 'borrador' check (estado in ('borrador', 'aprobado', 'enviado', 'fallido', 'descartado')),
  creado_por          public.actor_tipo not null,
  creado_por_id       text not null,
  aprobado_por        text,
  aprobado_at         timestamptz,
  enviado_at          timestamptz,
  contract_id         uuid references public.contratos (id) on delete set null,
  cargo_id            uuid references public.cargos (id) on delete set null,
  dedupe_key          text unique check (dedupe_key is null or length(dedupe_key) <= 200),
  proveedor           text,                      -- 'dry-run' | 'manual' | 'whatsapp_cloud'
  proveedor_msg_id    text,
  error               text check (error is null or length(error) <= 500),
  intentos            integer not null default 0,
  envio_iniciado_at   timestamptz,
  motivo_descarte     text check (motivo_descarte is null or length(motivo_descarte) <= 300),
  created_at          timestamptz not null default now(),
  check ((estado in ('aprobado', 'enviado', 'fallido')) = (aprobado_por is not null) or estado = 'descartado'),
  check ((estado = 'enviado') = (enviado_at is not null))
);
create index outbound_messages_estado_idx on public.outbound_messages (estado, created_at desc);
create index outbound_messages_cargo_idx on public.outbound_messages (cargo_id);

alter table public.outbound_messages enable row level security;
create policy admin_lee on public.outbound_messages for select to authenticated using ((select public.is_admin()));
revoke all on public.outbound_messages from anon, authenticated, service_role;
grant select on public.outbound_messages to authenticated;

-- ---------- queue_message: crea un BORRADOR (agentes, sistema y personas) ----------
create function public.queue_message(
  p_destinatario text, p_plantilla text, p_cuerpo text, p_variables jsonb default '{}'::jsonb,
  p_contract_id uuid default null, p_cargo_id uuid default null, p_dedupe_key text default null,
  p_destinatario_nombre text default null, p_actor_id text default null, p_minutes numeric default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; v_tel text; v_id uuid; v_unit uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, true);
  v_tel := public.normalizar_telefono_wa(p_destinatario);
  if v_tel is null then raise exception 'El teléfono del destinatario no es válido' using errcode = 'P0001'; end if;
  if p_plantilla is null or p_plantilla !~ '^[a-z][a-z0-9_]{2,39}$' then raise exception 'Plantilla no válida' using errcode = 'P0001'; end if;
  if p_cuerpo is null or length(btrim(p_cuerpo)) = 0 or length(p_cuerpo) > 4000 then raise exception 'El mensaje debe tener entre 1 y 4000 caracteres' using errcode = 'P0001'; end if;
  if jsonb_typeof(coalesce(p_variables, '{}'::jsonb)) <> 'object' then raise exception 'Las variables deben ser un objeto JSON' using errcode = 'P0001'; end if;
  if p_cargo_id is not null then
    select co.id, co.unidad_id into p_contract_id, v_unit from public.cargos ca join public.contratos co on co.id = ca.contrato_id where ca.id = p_cargo_id;
    if not found then raise exception 'El cargo no existe' using errcode = 'P0001'; end if;
  elsif p_contract_id is not null then
    select unidad_id into v_unit from public.contratos where id = p_contract_id;
    if not found then raise exception 'El contrato no existe' using errcode = 'P0001'; end if;
  end if;

  -- Idempotente: el mismo dedupe_key (p. ej. «cargo:<id>:atrasado:2026-12-15») devuelve el borrador que ya existe.
  if p_dedupe_key is not null then
    select id into v_id from public.outbound_messages where dedupe_key = p_dedupe_key;
    if found then return v_id; end if;
  end if;
  insert into public.outbound_messages (destinatario, destinatario_nombre, plantilla, variables, cuerpo, creado_por, creado_por_id, contract_id, cargo_id, dedupe_key)
  values (v_tel, left(nullif(btrim(coalesce(p_destinatario_nombre, '')), ''), 120), p_plantilla, coalesce(p_variables, '{}'::jsonb), btrim(p_cuerpo),
          a.tipo, a.id, p_contract_id, p_cargo_id, p_dedupe_key)
  on conflict (dedupe_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.outbound_messages where dedupe_key = p_dedupe_key; return v_id; end if;
  perform public.log_action('message_queued', a.tipo, a.id, v_unit, p_contract_id, p_minutes, null,
    jsonb_build_object('message_id', v_id, 'plantilla', p_plantilla, 'cargo_id', p_cargo_id));
  return v_id;
end $$;

-- ---------- Decisiones de personas ----------
create function public.approve_messages(p_ids uuid[], p_actor_id text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare a record; m record; n integer;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede aprobar mensajes' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then raise exception 'Selecciona entre 1 y 200 mensajes' using errcode = 'P0001'; end if;
  n := 0;
  for m in
    update public.outbound_messages set estado = 'aprobado', aprobado_por = a.id, aprobado_at = now()
     where id = any (p_ids) and estado = 'borrador' returning id, contract_id, plantilla
  loop
    n := n + 1;
    perform public.log_action('message_approved', a.tipo, a.id, null, m.contract_id, null, a.id, jsonb_build_object('message_id', m.id, 'plantilla', m.plantilla));
  end loop;
  return n;
end $$;

create function public.discard_message(p_id uuid, p_motivo text default null, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; m record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede descartar mensajes' using errcode = '42501'; end if;
  select * into m from public.outbound_messages where id = p_id for update;
  if not found then raise exception 'El mensaje no existe' using errcode = 'P0001'; end if;
  if m.estado not in ('borrador', 'aprobado', 'fallido') then raise exception 'Este mensaje ya no se puede descartar' using errcode = 'P0001'; end if;
  update public.outbound_messages set estado = 'descartado', motivo_descarte = left(nullif(btrim(coalesce(p_motivo, '')), ''), 300) where id = p_id;
  perform public.log_action('message_discarded', a.tipo, a.id, null, m.contract_id, null, null, jsonb_build_object('message_id', p_id, 'motivo', left(p_motivo, 300)));
end $$;

-- Reintento de un fallido: vuelve a «aprobado» (la persona ya lo había aprobado; se reenvía).
create function public.retry_message(p_id uuid, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; m record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede reintentar un envío' using errcode = '42501'; end if;
  select * into m from public.outbound_messages where id = p_id for update;
  if not found then raise exception 'El mensaje no existe' using errcode = 'P0001'; end if;
  if m.estado <> 'fallido' then raise exception 'Solo se reintentan los mensajes fallidos' using errcode = 'P0001'; end if;
  update public.outbound_messages set estado = 'aprobado', error = null, envio_iniciado_at = null where id = p_id;
  perform public.log_action('message_retry', a.tipo, a.id, null, m.contract_id, null, a.id, jsonb_build_object('message_id', p_id));
end $$;

-- Envío manual: la persona lo mandó ella misma desde WhatsApp («Abrir en WhatsApp»). Equivale a aprobar + enviar.
create function public.mark_message_sent_manually(p_id uuid, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; m record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede marcar un envío manual' using errcode = '42501'; end if;
  select * into m from public.outbound_messages where id = p_id for update;
  if not found then raise exception 'El mensaje no existe' using errcode = 'P0001'; end if;
  if m.estado not in ('borrador', 'aprobado', 'fallido') then raise exception 'Este mensaje ya no se puede marcar como enviado' using errcode = 'P0001'; end if;
  update public.outbound_messages
     set estado = 'enviado', enviado_at = now(), proveedor = 'manual', error = null, envio_iniciado_at = null,
         aprobado_por = coalesce(aprobado_por, a.id), aprobado_at = coalesce(aprobado_at, now())
   where id = p_id;
  perform public.log_action('message_sent', a.tipo, a.id, null, m.contract_id, null, a.id, jsonb_build_object('message_id', p_id, 'proveedor', 'manual'));
end $$;

-- ---------- Envío (solo la app en el servidor con service_role) ----------
-- Reserva el mensaje para enviarlo: devuelve el mensaje si estaba «aprobado» y nadie lo está enviando; si no, null.
create function public.begin_message_send(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.outbound_messages;
begin
  update public.outbound_messages set envio_iniciado_at = now(), intentos = intentos + 1
   where id = p_id and estado = 'aprobado' and (envio_iniciado_at is null or envio_iniciado_at < now() - interval '10 minutes')
   returning * into m;
  if not found then return null; end if;
  return jsonb_build_object('id', m.id, 'canal', m.canal, 'destinatario', m.destinatario, 'plantilla', m.plantilla,
                            'variables', m.variables, 'cuerpo', m.cuerpo, 'cargo_id', m.cargo_id, 'contract_id', m.contract_id);
end $$;

create function public.mark_message_sent(p_id uuid, p_proveedor text, p_proveedor_msg_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; m record;
begin
  select * into a from public.contexto_actor('mensajeria', false);
  select * into m from public.outbound_messages where id = p_id for update;
  if not found or m.estado <> 'aprobado' then raise exception 'El mensaje no está pendiente de envío' using errcode = 'P0001'; end if;
  update public.outbound_messages
     set estado = 'enviado', enviado_at = now(), proveedor = left(p_proveedor, 40), proveedor_msg_id = left(p_proveedor_msg_id, 200), error = null, envio_iniciado_at = null
   where id = p_id;
  perform public.log_action('message_sent', a.tipo, a.id, null, m.contract_id, null, m.aprobado_por,
    jsonb_build_object('message_id', p_id, 'proveedor', p_proveedor, 'plantilla', m.plantilla));
end $$;

create function public.mark_message_failed(p_id uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; m record;
begin
  select * into a from public.contexto_actor('mensajeria', false);
  select * into m from public.outbound_messages where id = p_id for update;
  if not found or m.estado <> 'aprobado' then raise exception 'El mensaje no está pendiente de envío' using errcode = 'P0001'; end if;
  update public.outbound_messages set estado = 'fallido', error = left(coalesce(nullif(btrim(p_error), ''), 'Error desconocido'), 500), envio_iniciado_at = null where id = p_id;
  perform public.log_action('message_failed', a.tipo, a.id, null, m.contract_id, null, m.aprobado_por,
    jsonb_build_object('message_id', p_id, 'error', left(p_error, 200)));
end $$;

-- ---------- list_overdue_charges: cargos con saldo vencido, para el agente de cobranza ----------
create function public.list_overdue_charges()
returns table (cargo_id uuid, contract_id uuid, inquilino text, telefono_wa text, propiedad text, unidad text, periodo date,
               monto numeric, saldo numeric, vence date, dias_atraso integer, clabe text, recordatorios_enviados integer, ultimo_recordatorio date)
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  select * into a from public.contexto_actor(null, true);
  return query
    select ca.id, co.id, i.nombre, public.normalizar_telefono_wa(i.telefono), pr.nombre, u.identificador, ca.periodo,
           ca.monto, ca.monto - coalesce(pg.pagado, 0), ca.vence, (public.hoy_mx() - ca.vence)::integer, co.clabe_referencia,
           ca.recordatorios_enviados, (select max(r.fecha) from public.recordatorios_log r where r.cargo_id = ca.id)
      from public.cargos ca
      join public.contratos co on co.id = ca.contrato_id
      join public.inquilinos i on i.id = co.inquilino_id
      join public.unidades u on u.id = co.unidad_id
      join public.propiedades pr on pr.id = u.propiedad_id
      left join lateral (select sum(p.monto) as pagado from public.pagos p where p.cargo_id = ca.id) pg on true
     where ca.vence < public.hoy_mx() and ca.monto - coalesce(pg.pagado, 0) > 0
     order by ca.vence, pr.nombre, u.identificador;
end $$;

-- ---------- Privilegios ----------
revoke all on function public.normalizar_telefono_wa(text) from public, anon, authenticated, service_role, agent;
revoke all on function public.queue_message(text, text, text, jsonb, uuid, uuid, text, text, text, numeric) from public, anon, authenticated, service_role, agent;
revoke all on function public.approve_messages(uuid[], text) from public, anon, authenticated, service_role, agent;
revoke all on function public.discard_message(uuid, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.retry_message(uuid, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.mark_message_sent_manually(uuid, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.begin_message_send(uuid) from public, anon, authenticated, service_role, agent;
revoke all on function public.mark_message_sent(uuid, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.mark_message_failed(uuid, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.list_overdue_charges() from public, anon, authenticated, service_role, agent;

-- Interna (las demás funciones la usan; el rol que ejecuta la función invocadora es el definer)
grant execute on function public.normalizar_telefono_wa(text) to authenticated, service_role, agent;
-- Personas administradoras, sistema y agentes (n8n)
grant execute on function public.queue_message(text, text, text, jsonb, uuid, uuid, text, text, text, numeric) to authenticated, service_role, agent;
grant execute on function public.list_overdue_charges() to authenticated, service_role, agent;
-- Solo personas administradoras (sesión autenticada)
grant execute on function public.approve_messages(uuid[], text) to authenticated;
grant execute on function public.discard_message(uuid, text, text) to authenticated;
grant execute on function public.retry_message(uuid, text) to authenticated;
grant execute on function public.mark_message_sent_manually(uuid, text) to authenticated;
-- Solo la app en el servidor
grant execute on function public.begin_message_send(uuid) to service_role;
grant execute on function public.mark_message_sent(uuid, text, text) to service_role;
grant execute on function public.mark_message_failed(uuid, text) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000017_colocacion_de_inquilinos.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 17 · Fase 5: colocación de inquilinos
--
--  · Estado de unidad 'en_colocacion' (la unidad se está promoviendo y hay aplicantes).
--  · applicants: aplicantes ligados a una unidad, con etapa
--      prospecto → documentos → evaluacion → aprobado | rechazado → contrato → entregado
--  · Evaluación: checklist con 4 reglas CONFIGURABLES (tabla configuracion): ingreso ≥ N× renta, buró sin atrasos
--    graves, mínimo de referencias y antigüedad laboral mínima. La base calcula cumple / no cumple por regla;
--    la DECISIÓN la toma siempre una persona (decide_applicant, solo administradores) y queda en action_log.
--  · NO se usa ni se guarda edad, estado civil, hijos, nacionalidad ni ningún otro dato de persona protegido:
--    la tabla no tiene esas columnas y la prueba supabase/tests/colocacion.sql lo vigila.
--  · Al pasar a 'contrato' (convert_applicant_to_contract) se crean el inquilino y el contrato (en borrador).
--  · Documentos en el bucket privado 'inquilinos' bajo aplicantes/{applicant_id}/… (solo admin; URLs firmadas).
--  · Todo lo que cambia datos vive en funciones SECURITY DEFINER; el rol agent y service_role no pueden ejecutarlas.
-- =============================================================================

-- La unidad en colocación. (Un valor nuevo de enum no se puede usar en esta misma transacción: aquí solo se agrega.)
alter type public.estado_unidad add value if not exists 'en_colocacion';

-- Una unidad en colocación no vuelve a 'vacia' sola; con contrato activo pasa a 'rentada'; al terminar el contrato
-- (ya 'rentada' sin activo) vuelve a 'vacia'. 'mantenimiento' y 'en_colocacion' sin contrato activo no se tocan.
create or replace function public.trg_sync_estado_unidad() returns trigger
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

-- ---------- Reglas configurables (0 = la regla no se exige) ----------
alter table public.configuracion
  add column colocacion_ingreso_multiplo     numeric(4,2) not null default 3 check (colocacion_ingreso_multiplo between 0 and 20),
  add column colocacion_buro_sin_graves      boolean      not null default true,
  add column colocacion_min_referencias      smallint     not null default 2 check (colocacion_min_referencias between 0 and 10),
  add column colocacion_antiguedad_min_meses smallint     not null default 6 check (colocacion_antiguedad_min_meses between 0 and 600);

insert into public.action_minutes (action_type, minutes) values
  ('placement_started', 1), ('placement_stopped', 0.5), ('applicant_created', 3), ('applicant_updated', 0),
  ('applicant_document_added', 1), ('applicant_document_removed', 0), ('applicant_stage_changed', 0.5),
  ('applicant_approved', 5), ('applicant_rejected', 3), ('applicant_converted', 15), ('applicant_delivered', 5);

-- ---------- Aplicantes ----------
create table public.applicants (
  id                       uuid primary key default gen_random_uuid(),
  unidad_id                uuid not null references public.unidades (id),
  etapa                    text not null default 'prospecto'
    check (etapa in ('prospecto', 'documentos', 'evaluacion', 'aprobado', 'rechazado', 'contrato', 'entregado')),
  nombre                   text not null check (length(btrim(nombre)) between 1 and 150),
  telefono                 text check (telefono is null or length(telefono) <= 30),
  email                    text check (email is null or (email = lower(email) and length(email) <= 150)),
  renta_propuesta          numeric(12,2) check (renta_propuesta is null or renta_propuesta > 0),
  -- Datos de la evaluación (solo estos; nada de edad, estado civil, hijos ni nacionalidad)
  ingreso_mensual_declarado numeric(12,2) check (ingreso_mensual_declarado is null or ingreso_mensual_declarado >= 0),
  ingreso_verificado       boolean not null default false,
  empleador                text check (empleador is null or length(empleador) <= 150),
  antiguedad_meses         integer check (antiguedad_meses is null or antiguedad_meses between 0 and 1200),
  buro_resultado           text check (buro_resultado is null or buro_resultado in ('sin_historial', 'sin_atrasos', 'atrasos_leves', 'atrasos_graves')),
  referencias              jsonb not null default '[]'::jsonb check (jsonb_typeof(referencias) = 'array' and jsonb_array_length(referencias) <= 10),
  documentos               jsonb not null default '[]'::jsonb check (jsonb_typeof(documentos) = 'array' and jsonb_array_length(documentos) <= 30),
  notas                    text check (notas is null or length(notas) <= 2000),
  -- Decisión humana
  decidido_por             text,
  decidido_at              timestamptz,
  decision_motivo          text check (decision_motivo is null or length(decision_motivo) <= 500),
  evaluacion_al_decidir    jsonb,
  -- Conversión
  inquilino_id             uuid references public.inquilinos (id),
  contrato_id              uuid references public.contratos (id),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check (not ingreso_verificado or ingreso_mensual_declarado is not null)
);
create index applicants_unidad_idx on public.applicants (unidad_id, etapa);
-- Un solo aplicante a la vez puede estar «en contrato» por unidad.
create unique index applicants_unidad_contrato_uniq on public.applicants (unidad_id) where etapa = 'contrato';
create trigger trg_updated_at before update on public.applicants for each row execute function public.set_updated_at();

alter table public.applicants enable row level security;
-- Solo administradores. El propietario NO ve aplicantes (datos personales de terceros).
create policy admin_lee on public.applicants for select to authenticated using ((select public.is_admin()));
revoke all on public.applicants from anon, authenticated, service_role;
grant select on public.applicants to authenticated;

-- ---------- Evaluación (interna): una fila por regla, cumple / no cumple ----------
create function public.calcular_evaluacion(p_a public.applicants) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.configuracion;
  v_reglas jsonb := '[]'::jsonb;
  v_n_refs integer;
  v_cumple boolean; v_activa boolean; v_det text; v_req text;
  v_todo boolean := true;
  v_fmt text := 'FM999G999G990D00';
begin
  select * into c from public.configuracion where id = 1;

  -- 1) Ingreso ≥ N × renta
  v_activa := c.colocacion_ingreso_multiplo > 0;
  v_req := 'Ingreso mensual ≥ ' || trim(trailing '.' from trim(trailing '0' from c.colocacion_ingreso_multiplo::text)) || '× la renta';
  if not v_activa then v_cumple := true; v_det := 'Regla desactivada';
  elsif p_a.renta_propuesta is null then v_cumple := false; v_det := 'Falta capturar la renta propuesta';
  elsif p_a.ingreso_mensual_declarado is null then v_cumple := false; v_det := 'Falta capturar el ingreso mensual';
  else
    v_cumple := p_a.ingreso_mensual_declarado >= c.colocacion_ingreso_multiplo * p_a.renta_propuesta;
    v_det := 'Ingreso $' || to_char(p_a.ingreso_mensual_declarado, v_fmt) || ' vs. $' ||
             to_char(c.colocacion_ingreso_multiplo * p_a.renta_propuesta, v_fmt) || ' requeridos' ||
             case when p_a.ingreso_verificado then ' (verificado)' else ' (sin verificar)' end;
  end if;
  v_reglas := v_reglas || jsonb_build_array(jsonb_build_object('clave', 'ingreso', 'regla', 'Ingreso suficiente', 'requisito', v_req,
    'activa', v_activa, 'cumple', v_cumple, 'detalle', v_det));
  v_todo := v_todo and v_cumple;

  -- 2) Buró sin atrasos graves
  v_activa := c.colocacion_buro_sin_graves;
  if not v_activa then v_cumple := true; v_det := 'Regla desactivada';
  elsif p_a.buro_resultado is null then v_cumple := false; v_det := 'Falta el resultado de buró';
  else v_cumple := p_a.buro_resultado <> 'atrasos_graves';
    v_det := case p_a.buro_resultado when 'sin_historial' then 'Sin historial crediticio' when 'sin_atrasos' then 'Sin atrasos'
                 when 'atrasos_leves' then 'Atrasos leves' else 'Atrasos graves' end;
  end if;
  v_reglas := v_reglas || jsonb_build_array(jsonb_build_object('clave', 'buro', 'regla', 'Buró sin atrasos graves', 'requisito', 'Sin atrasos graves en buró',
    'activa', v_activa, 'cumple', v_cumple, 'detalle', v_det));
  v_todo := v_todo and v_cumple;

  -- 3) Referencias (con nombre y teléfono)
  select count(*) into v_n_refs from jsonb_array_elements(p_a.referencias) r
   where nullif(btrim(coalesce(r ->> 'nombre', '')), '') is not null and nullif(btrim(coalesce(r ->> 'telefono', '')), '') is not null;
  v_activa := c.colocacion_min_referencias > 0;
  v_cumple := v_n_refs >= c.colocacion_min_referencias;
  v_reglas := v_reglas || jsonb_build_array(jsonb_build_object('clave', 'referencias', 'regla', 'Referencias', 'requisito', 'Al menos ' || c.colocacion_min_referencias || ' referencias completas',
    'activa', v_activa, 'cumple', v_cumple,
    'detalle', case when not v_activa then 'Regla desactivada' else v_n_refs || ' referencia(s) completa(s)' end));
  v_todo := v_todo and v_cumple;

  -- 4) Antigüedad laboral
  v_activa := c.colocacion_antiguedad_min_meses > 0;
  if not v_activa then v_cumple := true; v_det := 'Regla desactivada';
  elsif p_a.antiguedad_meses is null then v_cumple := false; v_det := 'Falta la antigüedad laboral';
  else v_cumple := p_a.antiguedad_meses >= c.colocacion_antiguedad_min_meses; v_det := p_a.antiguedad_meses || ' mes(es) en el empleo actual';
  end if;
  v_reglas := v_reglas || jsonb_build_array(jsonb_build_object('clave', 'antiguedad', 'regla', 'Antigüedad laboral', 'requisito', 'Al menos ' || c.colocacion_antiguedad_min_meses || ' meses',
    'activa', v_activa, 'cumple', v_cumple, 'detalle', v_det));
  v_todo := v_todo and v_cumple;

  return jsonb_build_object('reglas', v_reglas, 'cumple_todo', v_todo);
end $$;

-- Checklist de un aplicante (lectura; solo administradores)
create function public.evaluate_applicant(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; ap public.applicants;
begin
  select * into a from public.contexto_actor(null, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona administradora puede ver la evaluación' using errcode = '42501'; end if;
  select * into ap from public.applicants where id = p_id;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  return public.calcular_evaluacion(ap);
end $$;

-- ---------- Colocación de la unidad ----------
create function public.set_unit_placement(p_unidad uuid, p_activa boolean, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; u record;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede cambiar el estado de colocación' using errcode = '42501'; end if;
  select * into u from public.unidades where id = p_unidad for update;
  if not found then raise exception 'La unidad no existe' using errcode = 'P0001'; end if;
  if p_activa then
    if u.estado = 'en_colocacion' then return; end if;
    if u.estado <> 'vacia' then raise exception 'Solo una unidad vacía puede pasar a colocación' using errcode = 'P0001'; end if;
    update public.unidades set estado = 'en_colocacion' where id = p_unidad;
    perform public.log_action('placement_started', a.tipo, a.id, p_unidad, null, null, null, '{}'::jsonb);
  else
    if u.estado <> 'en_colocacion' then return; end if;
    if exists (select 1 from public.applicants where unidad_id = p_unidad and etapa = 'contrato') then
      raise exception 'Hay un aplicante con contrato en curso; ciérralo antes de terminar la colocación' using errcode = 'P0001';
    end if;
    update public.unidades set estado = 'vacia' where id = p_unidad;
    perform public.log_action('placement_stopped', a.tipo, a.id, p_unidad, null, null, null, '{}'::jsonb);
  end if;
end $$;

-- ---------- Alta y edición de aplicantes ----------
create function public.create_applicant(
  p_unidad uuid, p_nombre text, p_telefono text default null, p_email text default null,
  p_renta_propuesta numeric default null, p_actor_id text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a record; u record; v_id uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede registrar aplicantes' using errcode = '42501'; end if;
  select * into u from public.unidades where id = p_unidad for update;
  if not found then raise exception 'La unidad no existe' using errcode = 'P0001'; end if;
  if u.estado not in ('vacia', 'en_colocacion') then
    raise exception 'Solo se registran aplicantes en unidades vacías o en colocación' using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_nombre, '')), '') is null then raise exception 'Falta el nombre del aplicante' using errcode = 'P0001'; end if;
  if u.estado = 'vacia' then
    update public.unidades set estado = 'en_colocacion' where id = p_unidad;
    perform public.log_action('placement_started', a.tipo, a.id, p_unidad, null, null, null, '{}'::jsonb);
  end if;
  insert into public.applicants (unidad_id, nombre, telefono, email, renta_propuesta)
  values (p_unidad, btrim(p_nombre), nullif(btrim(coalesce(p_telefono, '')), ''), nullif(lower(btrim(coalesce(p_email, ''))), ''), p_renta_propuesta)
  returning id into v_id;
  perform public.log_action('applicant_created', a.tipo, a.id, p_unidad, null, null, null, jsonb_build_object('applicant_id', v_id));
  return v_id;
end $$;

-- p_datos acepta SOLO estas llaves (cualquier otra se rechaza): nombre, telefono, email, renta_propuesta,
-- ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias, notas.
create function public.update_applicant(p_id uuid, p_datos jsonb, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a record; ap public.applicants; k text;
  v_permitidas text[] := array['nombre','telefono','email','renta_propuesta','ingreso_mensual_declarado','ingreso_verificado',
                               'empleador','antiguedad_meses','buro_resultado','referencias','notas'];
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede editar aplicantes' using errcode = '42501'; end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then raise exception 'Datos inválidos' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_datos) loop
    if not k = any (v_permitidas) then raise exception 'El campo % no se puede capturar', k using errcode = 'P0001'; end if;
  end loop;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if ap.etapa not in ('prospecto', 'documentos', 'evaluacion') then
    raise exception 'El aplicante ya tiene una decisión; sus datos no se pueden cambiar' using errcode = 'P0001';
  end if;
  begin
    update public.applicants set
      nombre = case when p_datos ? 'nombre' then btrim(p_datos ->> 'nombre') else nombre end,
      telefono = case when p_datos ? 'telefono' then nullif(btrim(coalesce(p_datos ->> 'telefono', '')), '') else telefono end,
      email = case when p_datos ? 'email' then nullif(lower(btrim(coalesce(p_datos ->> 'email', ''))), '') else email end,
      renta_propuesta = case when p_datos ? 'renta_propuesta' then (p_datos ->> 'renta_propuesta')::numeric else renta_propuesta end,
      ingreso_mensual_declarado = case when p_datos ? 'ingreso_mensual_declarado' then (p_datos ->> 'ingreso_mensual_declarado')::numeric else ingreso_mensual_declarado end,
      ingreso_verificado = case when p_datos ? 'ingreso_verificado' then coalesce((p_datos ->> 'ingreso_verificado')::boolean, false) else ingreso_verificado end,
      empleador = case when p_datos ? 'empleador' then nullif(btrim(coalesce(p_datos ->> 'empleador', '')), '') else empleador end,
      antiguedad_meses = case when p_datos ? 'antiguedad_meses' then (p_datos ->> 'antiguedad_meses')::integer else antiguedad_meses end,
      buro_resultado = case when p_datos ? 'buro_resultado' then nullif(p_datos ->> 'buro_resultado', '') else buro_resultado end,
      referencias = case when p_datos ? 'referencias' then coalesce(p_datos -> 'referencias', '[]'::jsonb) else referencias end,
      notas = case when p_datos ? 'notas' then nullif(btrim(coalesce(p_datos ->> 'notas', '')), '') else notas end
    where id = p_id;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Algún dato del aplicante no es válido (revisa montos, buró, correo y referencias)' using errcode = 'P0001';
  end;
  perform public.log_action('applicant_updated', a.tipo, a.id, ap.unidad_id, null, null, null,
    jsonb_build_object('applicant_id', p_id, 'campos', (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_object_keys(p_datos) x)));
end $$;

-- Mover entre las etapas previas a la decisión (prospecto / documentos / evaluacion), en cualquier sentido.
create function public.set_applicant_stage(p_id uuid, p_etapa text, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede mover aplicantes de etapa' using errcode = '42501'; end if;
  if p_etapa is null or p_etapa not in ('prospecto', 'documentos', 'evaluacion') then
    raise exception 'La etapa solo puede ser prospecto, documentos o evaluación; aprobar o rechazar es una decisión' using errcode = 'P0001';
  end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if ap.etapa not in ('prospecto', 'documentos', 'evaluacion') then
    raise exception 'El aplicante ya tiene una decisión' using errcode = 'P0001';
  end if;
  if ap.etapa = p_etapa then return; end if;
  update public.applicants set etapa = p_etapa where id = p_id;
  perform public.log_action('applicant_stage_changed', a.tipo, a.id, ap.unidad_id, null, null, null,
    jsonb_build_object('applicant_id', p_id, 'de', ap.etapa, 'a', p_etapa));
end $$;

-- ---------- Documentos (el archivo ya está subido al bucket 'inquilinos'; aquí solo se registra) ----------
create function public.add_applicant_document(p_id uuid, p_tipo text, p_path text, p_nombre text default null, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede adjuntar documentos' using errcode = '42501'; end if;
  if p_tipo is null or p_tipo not in ('identificacion', 'comprobante_ingresos', 'comprobante_domicilio', 'buro', 'carta_laboral', 'otro') then
    raise exception 'Tipo de documento no válido' using errcode = 'P0001';
  end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if p_path is null or left(p_path, length('aplicantes/' || p_id::text || '/')) <> 'aplicantes/' || p_id::text || '/' or length(p_path) > 300 then
    raise exception 'La ruta del archivo no corresponde a este aplicante' using errcode = 'P0001';
  end if;
  if jsonb_array_length(ap.documentos) >= 30 then raise exception 'Demasiados documentos para este aplicante' using errcode = 'P0001'; end if;
  update public.applicants set documentos = documentos || jsonb_build_array(jsonb_build_object(
    'tipo', p_tipo, 'path', p_path, 'nombre', left(coalesce(nullif(btrim(p_nombre), ''), 'archivo'), 120), 'subido_at', now()))
  where id = p_id;
  perform public.log_action('applicant_document_added', a.tipo, a.id, ap.unidad_id, null, null, null,
    jsonb_build_object('applicant_id', p_id, 'tipo', p_tipo));
end $$;

-- Devuelve el path para que la app borre el archivo de Storage (null si no existía).
create function public.remove_applicant_document(p_id uuid, p_path text, p_actor_id text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants; v_doc jsonb;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede quitar documentos' using errcode = '42501'; end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  select d into v_doc from jsonb_array_elements(ap.documentos) d where d ->> 'path' = p_path limit 1;
  if v_doc is null then return null; end if;
  update public.applicants set documentos = (select coalesce(jsonb_agg(d), '[]'::jsonb) from jsonb_array_elements(documentos) d where d ->> 'path' <> p_path)
   where id = p_id;
  perform public.log_action('applicant_document_removed', a.tipo, a.id, ap.unidad_id, null, null, null,
    jsonb_build_object('applicant_id', p_id, 'tipo', v_doc ->> 'tipo'));
  return p_path;
end $$;

-- ---------- Decisión (SOLO una persona) ----------
-- Aprobar con reglas incumplidas exige una justificación. El checklist del momento queda en el aplicante y en action_log.
create function public.decide_applicant(p_id uuid, p_decision text, p_motivo text default null, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants; v_eval jsonb; v_motivo text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 500);
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede aprobar o rechazar un aplicante' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('aprobado', 'rechazado') then
    raise exception 'La decisión debe ser aprobado o rechazado' using errcode = 'P0001';
  end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if ap.etapa <> 'evaluacion' then
    raise exception 'El aplicante debe estar en la etapa de evaluación para decidir' using errcode = 'P0001';
  end if;
  v_eval := public.calcular_evaluacion(ap);
  if p_decision = 'rechazado' and v_motivo is null then
    raise exception 'Indica el motivo del rechazo' using errcode = 'P0001';
  end if;
  if p_decision = 'aprobado' and not (v_eval ->> 'cumple_todo')::boolean and v_motivo is null then
    raise exception 'El aplicante no cumple todas las reglas; escribe por qué se aprueba de todos modos' using errcode = 'P0001';
  end if;
  update public.applicants
     set etapa = p_decision, decidido_por = a.id, decidido_at = now(), decision_motivo = v_motivo, evaluacion_al_decidir = v_eval
   where id = p_id;
  perform public.log_action(case when p_decision = 'aprobado' then 'applicant_approved' else 'applicant_rejected' end,
    a.tipo, a.id, ap.unidad_id, null, null, a.id,
    jsonb_build_object('applicant_id', p_id, 'motivo', v_motivo, 'cumple_todo', v_eval -> 'cumple_todo', 'reglas', v_eval -> 'reglas'));
end $$;

-- ---------- Pasar a contrato: crea inquilino + contrato (borrador) a partir del aplicante ----------
create function public.convert_applicant_to_contract(
  p_id uuid, p_renta numeric, p_deposito numeric, p_dia_pago integer, p_fecha_inicio date, p_fecha_fin date, p_actor_id text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants; u record; v_inq uuid; v_con uuid;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede pasar un aplicante a contrato' using errcode = '42501'; end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if ap.etapa <> 'aprobado' then raise exception 'Solo un aplicante aprobado puede pasar a contrato' using errcode = 'P0001'; end if;
  select * into u from public.unidades where id = ap.unidad_id for update;
  if u.estado not in ('en_colocacion', 'vacia') then
    raise exception 'La unidad debe estar en colocación (o vacía) para firmar contrato' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.contratos where unidad_id = ap.unidad_id and estado = 'activo') then
    raise exception 'La unidad ya tiene un contrato activo' using errcode = 'P0001';
  end if;
  if p_renta is null or p_renta <= 0 then raise exception 'La renta debe ser mayor a cero' using errcode = 'P0001'; end if;
  if p_deposito is null or p_deposito < 0 then raise exception 'El depósito no puede ser negativo' using errcode = 'P0001'; end if;
  if p_dia_pago is null or p_dia_pago not between 1 and 28 then raise exception 'El día de pago debe estar entre 1 y 28' using errcode = 'P0001'; end if;
  if p_fecha_inicio is null or p_fecha_fin is null or p_fecha_fin <= p_fecha_inicio then
    raise exception 'La fecha de fin debe ser posterior a la de inicio' using errcode = 'P0001';
  end if;

  insert into public.inquilinos (nombre, telefono, email, ingreso_mensual_declarado, ingreso_verificado, empleador, antiguedad_meses, buro_resultado, referencias)
  values (ap.nombre, ap.telefono, ap.email, ap.ingreso_mensual_declarado, ap.ingreso_verificado, ap.empleador, ap.antiguedad_meses, ap.buro_resultado, ap.referencias)
  returning id into v_inq;
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
  values (ap.unidad_id, v_inq, p_renta, p_deposito, p_dia_pago, p_fecha_inicio, p_fecha_fin, 'borrador')
  returning id into v_con;
  if u.estado = 'vacia' then update public.unidades set estado = 'en_colocacion' where id = ap.unidad_id; end if;
  update public.applicants set etapa = 'contrato', inquilino_id = v_inq, contrato_id = v_con where id = p_id;
  perform public.log_action('applicant_converted', a.tipo, a.id, ap.unidad_id, v_con, null, a.id,
    jsonb_build_object('applicant_id', p_id, 'inquilino_id', v_inq, 'contrato_id', v_con));
  return jsonb_build_object('inquilino_id', v_inq, 'contrato_id', v_con);
end $$;

-- Entrega de la unidad: el contrato ya está activo (la unidad pasó a 'rentada' por el trigger).
create function public.mark_applicant_delivered(p_id uuid, p_actor_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare a record; ap public.applicants;
begin
  select * into a from public.contexto_actor(p_actor_id, false);
  if a.tipo <> 'human' then raise exception 'Solo una persona puede registrar la entrega' using errcode = '42501'; end if;
  select * into ap from public.applicants where id = p_id for update;
  if not found then raise exception 'El aplicante no existe' using errcode = 'P0001'; end if;
  if ap.etapa <> 'contrato' then raise exception 'Solo se entrega la unidad a un aplicante con contrato' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.contratos where id = ap.contrato_id and estado = 'activo') then
    raise exception 'Activa el contrato antes de registrar la entrega' using errcode = 'P0001';
  end if;
  update public.applicants set etapa = 'entregado' where id = p_id;
  perform public.log_action('applicant_delivered', a.tipo, a.id, ap.unidad_id, ap.contrato_id, null, null, jsonb_build_object('applicant_id', p_id));
end $$;

-- ---------- Permisos: solo personas administradoras (sesión autenticada); ni service_role ni agent ----------
revoke all on function public.calcular_evaluacion(public.applicants) from public, anon, authenticated, service_role, agent;
revoke all on function public.evaluate_applicant(uuid) from public, anon, authenticated, service_role, agent;
revoke all on function public.set_unit_placement(uuid, boolean, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.create_applicant(uuid, text, text, text, numeric, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.update_applicant(uuid, jsonb, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.set_applicant_stage(uuid, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.add_applicant_document(uuid, text, text, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.remove_applicant_document(uuid, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.decide_applicant(uuid, text, text, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.convert_applicant_to_contract(uuid, numeric, numeric, integer, date, date, text) from public, anon, authenticated, service_role, agent;
revoke all on function public.mark_applicant_delivered(uuid, text) from public, anon, authenticated, service_role, agent;

grant execute on function public.evaluate_applicant(uuid) to authenticated;
grant execute on function public.set_unit_placement(uuid, boolean, text) to authenticated;
grant execute on function public.create_applicant(uuid, text, text, text, numeric, text) to authenticated;
grant execute on function public.update_applicant(uuid, jsonb, text) to authenticated;
grant execute on function public.set_applicant_stage(uuid, text, text) to authenticated;
grant execute on function public.add_applicant_document(uuid, text, text, text, text) to authenticated;
grant execute on function public.remove_applicant_document(uuid, text, text) to authenticated;
grant execute on function public.decide_applicant(uuid, text, text, text) to authenticated;
grant execute on function public.convert_applicant_to_contract(uuid, numeric, numeric, integer, date, date, text) to authenticated;
grant execute on function public.mark_applicant_delivered(uuid, text) to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000018_modelo_comercial_y_garantia.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 18 · Fase 6: modelo comercial por propietario y datos de garantía por contrato
--
--  · Propietario: tipo_comision ('porcentaje' | 'porcentaje_con_tope' | 'fija'), comision_valor, comision_tope y
--    comision_colocacion. generate_settlement() usa el modelo del propietario (calcular_comision) y guarda en la
--    liquidación una FOTO del modelo con el que se calculó (comision_tipo/valor/tope), para que un cambio posterior
--    no reescriba el pasado.
--      porcentaje           comisión = valor % × rentas cobradas
--      porcentaje_con_tope  igual, pero nunca más que el tope (MXN por liquidación)
--      fija                 comisión = valor (MXN) por liquidación en la que hubo rentas cobradas (si no se cobró nada, 0)
--    comision_colocacion (MXN) SOLO se guarda y se muestra: aún no se cobra en ninguna liquidación.
--  · propietarios.comision_pct se conserva como espejo (valor si es porcentaje; 0 si es fija) para lo que ya lo lee.
--  · Contrato: tiene_garantia (antes garantia_pago), proveedor_garantia, poliza_numero, poliza_vigencia.
--    Solo campos y visualización: ninguna lógica de pago de garantía.
-- =============================================================================

-- ---------- Propietarios ----------
alter table public.propietarios
  add column tipo_comision text not null default 'porcentaje' check (tipo_comision in ('porcentaje', 'porcentaje_con_tope', 'fija')),
  add column comision_valor numeric(12,2) check (comision_valor is null or comision_valor >= 0),
  add column comision_tope numeric(12,2) check (comision_tope is null or comision_tope > 0),
  add column comision_colocacion numeric(12,2) not null default 0 check (comision_colocacion >= 0);
update public.propietarios set comision_valor = comision_pct;
alter table public.propietarios alter column comision_valor set not null;
alter table public.propietarios
  add constraint propietarios_comision_modelo check (
    (tipo_comision = 'fija' or comision_valor <= 100)
    and (tipo_comision <> 'porcentaje_con_tope' or comision_tope is not null)
    and (tipo_comision = 'porcentaje_con_tope' or comision_tope is null));

-- Mantiene comision_pct (espejo) y acepta escrituras antiguas que solo traen comision_pct.
create function public.trg_propietario_comision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.comision_valor is null then new.comision_valor := new.comision_pct; end if;
  elsif new.comision_pct is distinct from old.comision_pct and new.comision_valor is not distinct from old.comision_valor and new.tipo_comision <> 'fija' then
    new.comision_valor := new.comision_pct;
  end if;
  if new.tipo_comision <> 'porcentaje_con_tope' then new.comision_tope := null; end if;
  new.comision_pct := case when new.tipo_comision = 'fija' then 0 else least(new.comision_valor, 100) end;
  return new;
end $$;
create trigger trg_comision before insert or update on public.propietarios
  for each row execute function public.trg_propietario_comision();
revoke all on function public.trg_propietario_comision() from public, anon, authenticated, service_role;

-- ---------- Liquidaciones: foto del modelo usado ----------
alter table public.liquidaciones
  add column comision_tipo text not null default 'porcentaje' check (comision_tipo in ('porcentaje', 'porcentaje_con_tope', 'fija')),
  add column comision_valor numeric(12,2),
  add column comision_tope numeric(12,2);
update public.liquidaciones set comision_valor = comision_pct;
alter table public.liquidaciones alter column comision_valor set not null, alter column comision_valor set default 0;

-- ---------- Cálculo de la comisión (interna; la usa generate_settlement) ----------
create function public.calcular_comision(p_tipo text, p_valor numeric, p_tope numeric, p_cobrado numeric) returns numeric
language sql immutable set search_path = '' as $$
  select case p_tipo
    when 'fija' then case when p_cobrado > 0 then round(p_valor, 2) else 0 end
    when 'porcentaje_con_tope' then least(round(p_cobrado * p_valor / 100, 2), p_tope)
    else round(p_cobrado * p_valor / 100, 2) end
$$;
revoke all on function public.calcular_comision(text, numeric, numeric, numeric) from public, anon, authenticated, service_role, agent;

-- ---------- generate_settlement con el modelo del propietario ----------
create or replace function public.generate_settlement(p_propietario_id uuid, p_periodo date, p_actor_id text default null, p_minutes numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a record; o record; ex record;
  v_fin date; v_cobrado numeric; v_gastos numeric; v_comision numeric; v_prev numeric; v_saldo numeric; v_neto numeric;
  v_abierto date; v_pend_n integer; v_pend_m numeric; v_id uuid; v_nueva boolean;
begin
  select * into a from public.contexto_actor(p_actor_id, true);
  if p_periodo is null or extract(day from p_periodo) <> 1 then raise exception 'El periodo debe ser el primer día del mes' using errcode = 'P0001'; end if;
  if p_periodo > date_trunc('month', public.hoy_mx())::date then raise exception 'No se liquidan meses futuros' using errcode = 'P0001'; end if;
  select id, comision_pct, tipo_comision, comision_valor, comision_tope into o from public.propietarios where id = p_propietario_id;
  if not found then raise exception 'El propietario no existe' using errcode = 'P0001'; end if;

  select * into ex from public.liquidaciones where propietario_id = p_propietario_id and periodo = p_periodo for update;
  if found and ex.estado = 'pagada' then raise exception 'La liquidación de ese periodo ya está pagada' using errcode = 'P0001'; end if;
  select min(periodo) into v_abierto from public.liquidaciones where propietario_id = p_propietario_id and estado = 'borrador' and periodo < p_periodo;
  if v_abierto is not null then raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_abierto, 'YYYY-MM') using errcode = 'P0001'; end if;

  v_fin := (p_periodo + interval '1 month')::date;
  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin and cobrar_a_propietario and aprobacion in ('no_requerida', 'aprobado');
  select count(*), coalesce(sum(monto), 0) into v_pend_n, v_pend_m from public.v_gastos_liquidables
   where propietario_id = p_propietario_id and liquidacion_id is null and fecha < v_fin and cobrar_a_propietario and aprobacion = 'pendiente_aprobacion_propietario';

  select neto into v_prev from public.liquidaciones where propietario_id = p_propietario_id and periodo < p_periodo order by periodo desc limit 1;
  v_saldo := least(coalesce(v_prev, 0), 0);
  v_comision := public.calcular_comision(o.tipo_comision, o.comision_valor, o.comision_tope, v_cobrado);
  v_neto := v_cobrado - v_comision - v_gastos + v_saldo;
  if ex.id is null and v_cobrado = 0 and v_gastos = 0 and v_saldo = 0 then
    raise exception 'No hay movimientos que liquidar en este periodo' using errcode = 'P0001';
  end if;

  v_nueva := ex.id is null;
  insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision_tipo, comision_valor, comision_tope, comision, gastos, saldo_anterior, neto, estado)
  values (p_propietario_id, p_periodo, v_cobrado, o.comision_pct, o.tipo_comision, o.comision_valor, o.comision_tope, v_comision, v_gastos, v_saldo, v_neto, 'borrador')
  on conflict (propietario_id, periodo) do update
    set rentas_cobradas = excluded.rentas_cobradas, comision_pct = excluded.comision_pct, comision_tipo = excluded.comision_tipo,
        comision_valor = excluded.comision_valor, comision_tope = excluded.comision_tope, comision = excluded.comision,
        gastos = excluded.gastos, saldo_anterior = excluded.saldo_anterior, neto = excluded.neto
  returning id into v_id;

  perform public.log_action('settlement_generated', a.tipo, a.id, null, null, p_minutes, null,
    jsonb_build_object('liquidacion_id', v_id, 'propietario_id', p_propietario_id, 'periodo', p_periodo, 'rentas_cobradas', v_cobrado,
                       'comision', v_comision, 'comision_tipo', o.tipo_comision, 'gastos', v_gastos, 'saldo_anterior', v_saldo, 'neto', v_neto,
                       'gastos_pendientes_aprobacion', v_pend_n, 'creada', v_nueva));
  return jsonb_build_object('id', v_id, 'creada', v_nueva, 'rentas_cobradas', v_cobrado, 'comision_pct', o.comision_pct, 'comision_tipo', o.tipo_comision, 'comision', v_comision,
                            'gastos', v_gastos, 'saldo_anterior', v_saldo, 'neto', v_neto,
                            'gastos_pendientes', v_pend_n, 'gastos_pendientes_monto', v_pend_m);
end $$;

-- ---------- Contratos: garantía (solo campos) ----------
alter table public.contratos rename column garantia_pago to tiene_garantia;
alter table public.contratos
  add column proveedor_garantia text check (proveedor_garantia is null or length(btrim(proveedor_garantia)) between 1 and 150),
  add column poliza_numero text check (poliza_numero is null or length(btrim(poliza_numero)) between 1 and 80),
  add column poliza_vigencia date,
  add constraint contratos_garantia_datos check (tiene_garantia or (proveedor_garantia is null and poliza_numero is null and poliza_vigencia is null));

commit;

-- ---------------------------------------------------------------------------
-- 20260101000019_clabe_valida_en_check.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 19 · Corrige «No tienes permiso» al crear/editar contratos
--
-- La migración 14 revocó EXECUTE sobre public.clabe_valida() a todos los roles, pero esa misma migración la usa en el
-- CHECK `contratos_clabe_valida`. Postgres comprueba el permiso de ejecución de las funciones de un CHECK con el rol
-- que escribe (aunque la CLABE sea null y la función no llegue a llamarse), así que cualquier insert/update directo en
-- `contratos` desde una sesión de administrador fallaba con 42501.
--
-- La función es pura (solo valida el dígito verificador de un texto, no lee ni escribe tablas), por lo que conceder
-- EXECUTE es seguro. La CLABE sigue asignándose solo con assign_clabe() (lo exige el trigger trg_contratos_clabe).
-- =============================================================================
grant execute on function public.clabe_valida(text) to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000020_calcular_digito_clabe_en_check.sql
-- ---------------------------------------------------------------------------
begin;

-- =============================================================================
-- Anzu Rentas · Migración 20 · Completa la 19: clabe_valida() llama a calcular_digito_clabe()
--
-- Al EDITAR un contrato (UPDATE), el CHECK `contratos_clabe_valida` ejecuta clabe_valida(), que a su vez llama a
-- calcular_digito_clabe(). Esta segunda función también estaba revocada (migración 14), así que el UPDATE fallaba con
-- «permission denied for function calcular_digito_clabe» (42501). Es pura: solo calcula un dígito a partir de un texto.
-- =============================================================================
grant execute on function public.calcular_digito_clabe(text) to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------
-- 20260101000021_aprobacion_gasto_desde_portal.sql
-- ---------------------------------------------------------------------------
begin;

-- Aprobación de gastos grandes también desde el portal (con sesión de propietario), además del enlace de un solo uso.
-- Misma regla y misma tabla de estado: la decisión vive en gastos.aprobacion, así que no puede decidirse dos veces
-- (la segunda vía ve «ya no está pendiente»). Los enlaces abiertos del gasto quedan invalidados (decision = 'reemplazado')
-- y la decisión se registra en action_log con canal = 'portal'.
create function public.decide_expense_approval_owner(p_gasto_id uuid, p_decision text, p_nota text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_mio uuid; g record; v_quien text; v_nota text;
begin
  v_mio := public.mi_propietario_id();
  if v_mio is null then raise exception 'Solo el propietario puede decidir este gasto' using errcode = 'P0001'; end if;
  if p_decision not in ('aprobar', 'rechazar') then raise exception 'Decisión no válida' using errcode = 'P0001'; end if;
  select ga.id, ga.unidad_id, ga.monto, ga.aprobacion, ga.liquidacion_id, pr.propietario_id into g
    from public.gastos ga join public.unidades u on u.id = ga.unidad_id join public.propiedades pr on pr.id = u.propiedad_id
   where ga.id = p_gasto_id for update of ga;
  -- Un gasto de otro propietario se trata como inexistente (no revela que existe).
  if not found or g.propietario_id <> v_mio then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  if g.aprobacion <> 'pendiente_aprobacion_propietario' or g.liquidacion_id is not null then
    raise exception 'Este gasto ya no está pendiente de aprobación' using errcode = 'P0001';
  end if;
  v_quien := 'owner:' || v_mio::text;
  v_nota := left(nullif(btrim(coalesce(p_nota, '')), ''), 500);
  if p_decision = 'aprobar' then
    update public.gastos set aprobacion = 'aprobado', aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = v_nota where id = g.id;
  else
    update public.gastos set aprobacion = 'rechazado', cobrar_a_propietario = false, aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = v_nota where id = g.id;
  end if;
  -- Ningún enlace pendiente de este gasto puede usarse después.
  update public.aprobaciones_gasto set usada_en = now(), decision = 'reemplazado' where gasto_id = g.id and usada_en is null;
  perform public.log_action(case when p_decision = 'aprobar' then 'expense_approved' else 'expense_rejected' end, 'human', v_quien,
    g.unidad_id, null, null, v_quien,
    jsonb_build_object('gasto_id', g.id, 'monto', g.monto, 'nota', v_nota, 'canal', 'portal'));
  return case when p_decision = 'aprobar' then 'aprobado' else 'rechazado' end;
end $$;

revoke all on function public.decide_expense_approval_owner(uuid, text, text) from public, anon, authenticated, service_role, agent;
grant execute on function public.decide_expense_approval_owner(uuid, text, text) to authenticated;

commit;
