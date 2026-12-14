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
