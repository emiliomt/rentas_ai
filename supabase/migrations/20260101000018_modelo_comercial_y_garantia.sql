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
