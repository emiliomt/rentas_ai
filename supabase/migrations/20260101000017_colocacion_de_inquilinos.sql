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
