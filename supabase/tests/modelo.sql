-- Pruebas de la Fase 6: modelo comercial por propietario (porcentaje / con tope / fija) y datos de garantía del contrato.
-- Arma su propio escenario (propietarios nuevos); no depende del estado de la semilla.

-- propietario + propiedad + unidad + contrato activo + cargo + un pago de `p_monto` en el periodo anterior → id del propietario
create function pg_temp.escenario(p_tipo text, p_valor numeric, p_tope numeric, p_monto numeric) returns uuid
language plpgsql as $f$
declare
  v_per date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_o uuid; v_pr uuid; v_u uuid; v_i uuid; v_c uuid; v_k uuid; v_tag text := substr(gen_random_uuid()::text, 1, 8);
begin
  insert into public.propietarios (nombre, email, tipo_comision, comision_valor, comision_tope, comision_pct)
  values ('Prop ' || v_tag, v_tag || '@modelo.test', p_tipo, p_valor, p_tope, case when p_tipo = 'fija' then 0 else p_valor end) returning id into v_o;
  insert into public.propiedades (nombre, direccion, ciudad, propietario_id) values ('Casa ' || v_tag, 'Calle 1', 'Saltillo', v_o) returning id into v_pr;
  insert into public.unidades (propiedad_id, identificador, estado) values (v_pr, 'U1', 'vacia') returning id into v_u;
  insert into public.inquilinos (nombre) values ('Inq ' || v_tag) returning id into v_i;
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
  values (v_u, v_i, greatest(p_monto, 1000), greatest(p_monto, 1000), 5, v_per - 60, v_per + 300, 'activo') returning id into v_c;
  insert into public.cargos (contrato_id, periodo, monto, vence) values (v_c, v_per, greatest(p_monto, 1000), v_per + 4) returning id into v_k;
  if p_monto > 0 then insert into public.pagos (cargo_id, monto, fecha, metodo) values (v_k, p_monto, v_per + 3, 'spei'); end if;
  return v_o;
end $f$;

do $$
declare
  v_per date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_o uuid; v_o2 uuid; r jsonb; l public.liquidaciones;
begin
  -- ===== calcular_comision (pura) =====
  assert public.calcular_comision('porcentaje', 5, null, 10000) = 500, '5 % de 10,000';
  assert public.calcular_comision('porcentaje', 4.5, null, 12345.67) = 555.56, 'redondeo al centavo';
  assert public.calcular_comision('porcentaje_con_tope', 5, 300, 10000) = 300, 'el tope manda';
  assert public.calcular_comision('porcentaje_con_tope', 5, 800, 10000) = 500, 'bajo el tope: el porcentaje';
  assert public.calcular_comision('fija', 450, null, 10000) = 450, 'fija';
  assert public.calcular_comision('fija', 450, null, 0) = 0, 'fija sin cobros: 0';
  assert public.calcular_comision('porcentaje', 5, null, 0) = 0, 'sin cobros no hay comisión';

  -- ===== las liquidaciones usan el modelo del propietario y guardan su foto =====
  v_o := pg_temp.escenario('porcentaje', 5, null, 10000);
  r := public.generate_settlement(v_o, v_per);
  assert (r ->> 'comision')::numeric = 500 and r ->> 'comision_tipo' = 'porcentaje', 'porcentaje: 500';
  select * into l from public.liquidaciones where id = (r ->> 'id')::uuid;
  assert l.comision = 500 and l.comision_tipo = 'porcentaje' and l.comision_valor = 5 and l.comision_tope is null and l.neto = 9500, 'foto del modelo (porcentaje)';

  v_o := pg_temp.escenario('porcentaje_con_tope', 5, 300, 10000);
  r := public.generate_settlement(v_o, v_per);
  select * into l from public.liquidaciones where id = (r ->> 'id')::uuid;
  assert l.comision = 300 and l.comision_tipo = 'porcentaje_con_tope' and l.comision_tope = 300 and l.neto = 9700, 'con tope: 300';

  v_o := pg_temp.escenario('fija', 450, null, 10000);
  r := public.generate_settlement(v_o, v_per);
  select * into l from public.liquidaciones where id = (r ->> 'id')::uuid;
  assert l.comision = 450 and l.comision_tipo = 'fija' and l.comision_valor = 450 and l.comision_pct = 0 and l.neto = 9550, 'fija: 450';

  -- cambiar el modelo y regenerar el borrador: la foto se actualiza; una liquidación pagada ya no cambia
  update public.propietarios set tipo_comision = 'porcentaje', comision_valor = 10 where id = v_o;
  assert (select comision_pct from public.propietarios where id = v_o) = 10, 'espejo comision_pct';
  r := public.generate_settlement(v_o, v_per);
  select * into l from public.liquidaciones where id = (r ->> 'id')::uuid;
  assert l.comision = 1000 and l.comision_tipo = 'porcentaje' and l.comision_valor = 10, 'borrador recalculado con el modelo nuevo';

  -- ===== restricciones del propietario =====
  v_o2 := pg_temp.escenario('porcentaje', 5, null, 0);
  begin update public.propietarios set tipo_comision = 'porcentaje_con_tope' where id = v_o2; assert false, 'con tope exige tope'; exception when check_violation then null; end;
  begin update public.propietarios set comision_valor = 101 where id = v_o2; assert false, 'porcentaje > 100'; exception when check_violation then null; end;
  begin update public.propietarios set tipo_comision = 'rara' where id = v_o2; assert false, 'tipo inválido'; exception when check_violation then null; end;
  begin update public.propietarios set comision_colocacion = -1 where id = v_o2; assert false, 'colocación negativa'; exception when check_violation then null; end;
  update public.propietarios set tipo_comision = 'fija', comision_valor = 2500, comision_colocacion = 3000 where id = v_o2;
  assert (select comision_pct from public.propietarios where id = v_o2) = 0 and (select comision_valor from public.propietarios where id = v_o2) = 2500, 'fija admite montos > 100; espejo = 0';
  update public.propietarios set tipo_comision = 'porcentaje', comision_valor = 5, comision_tope = 700 where id = v_o2;
  assert (select comision_tope from public.propietarios where id = v_o2) is null, 'el tope solo vale con «con tope»';
  -- escritura antigua que solo cambia comision_pct sigue funcionando
  update public.propietarios set comision_pct = 7 where id = v_o2;
  assert (select comision_valor from public.propietarios where id = v_o2) = 7, 'comision_pct legado actualiza el valor';
  assert (select comision_colocacion from public.propietarios where id = v_o2) = 3000, 'comision_colocacion se conserva';

  -- ===== garantía del contrato: solo campos =====
  declare v_c uuid := (select id from public.contratos order by id limit 1);
  begin
    begin update public.contratos set tiene_garantia = false, poliza_numero = 'X-1' where id = v_c; assert false, 'datos de póliza sin garantía'; exception when check_violation then null; end;
    update public.contratos set tiene_garantia = true, proveedor_garantia = 'Proveedor Demo', poliza_numero = 'POL-1', poliza_vigencia = current_date + 100 where id = v_c;
    assert (select tiene_garantia from public.contratos where id = v_c) and (select poliza_numero from public.contratos where id = v_c) = 'POL-1', 'garantía guardada';
    update public.contratos set tiene_garantia = false, proveedor_garantia = null, poliza_numero = null, poliza_vigencia = null where id = v_c;
  end;

  -- ===== calcular_comision es interna =====
  set local role authenticated;
  begin perform public.calcular_comision('fija', 1, null, 1); assert false, 'no ejecutable por usuarios'; exception when insufficient_privilege then null; end;
  reset role;
end $$;
