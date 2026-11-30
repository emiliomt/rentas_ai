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
