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
