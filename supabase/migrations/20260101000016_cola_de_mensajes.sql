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
