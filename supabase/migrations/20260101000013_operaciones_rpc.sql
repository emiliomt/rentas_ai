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
