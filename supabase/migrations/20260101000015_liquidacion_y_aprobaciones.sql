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
