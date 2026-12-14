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
