-- Pruebas de la Fase 2: CLABE por contrato, webhook de pagos, conciliación y comprobantes por verificar.
-- Se ejecuta DESPUÉS de migraciones + seed + rls.sql + funciones.sql. Cada bloque falla con ASSERT/excepción.
-- Contratos de la semilla: e…05 = Depto 102 (moroso: cargo del mes pasado y de este mes sin pagos, renta 11,500),
-- e…06 = Depto 201 (renta 13,000, pago parcial), e…01 = Casa 1 (renta 8,500). Identidades: admin f…01 · María f…02.

-- ============ CLABE ============
do $$
declare v_c1 text; v_c2 text; v_n integer;
begin
  assert public.clabe_valida('002010077777777771'), 'CLABE de ejemplo válida (pesos 3-7-1)';
  assert not public.clabe_valida('002010077777777772'), 'dígito verificador incorrecto';
  assert not public.clabe_valida('00201007777777777'), '17 dígitos no es CLABE';
  assert not public.clabe_valida('00201007777777777a'), 'solo dígitos';

  select count(*) into v_n from public.contratos where estado = 'activo' and clabe_referencia is not null;
  assert v_n = (select count(*) from public.contratos where estado = 'activo'), 'semilla: cada contrato activo tiene CLABE';
  assert (select count(distinct clabe_referencia) from public.contratos) = (select count(clabe_referencia) from public.contratos), 'CLABE única por contrato';
  assert not exists (select 1 from public.contratos where clabe_referencia is not null and not public.clabe_valida(clabe_referencia)), 'todas las CLABE de la semilla son válidas';

  select clabe_referencia into v_c1 from public.contratos where id = 'e1000000-0000-4000-8000-000000000001';
  select clabe_referencia into v_c2 from public.contratos where id = 'e1000000-0000-4000-8000-000000000002';

  -- No se escribe la CLABE directo, aunque la sesión sea de superusuario: lo impide el trigger
  begin update public.contratos set clabe_referencia = '002010077777777771' where id = 'e1000000-0000-4000-8000-000000000001';
        assert false, 'update directo debe fallar'; exception when raise_exception then assert sqlerrm like '%assign_clabe%', sqlerrm; end;
  -- assign_clabe: idempotente con la misma CLABE; distinta o repetida en otro contrato, no
  assert public.assign_clabe('e1000000-0000-4000-8000-000000000001', v_c1) = v_c1, 'misma CLABE: idempotente';
  begin perform public.assign_clabe('e1000000-0000-4000-8000-000000000001', '002010077777777771'); assert false, 'otra CLABE';
        exception when others then assert sqlerrm like '%ya tiene una CLABE%', sqlerrm; end;
  begin perform public.assign_clabe('e1000000-0000-4000-8000-000000000002', v_c1); assert false, 'CLABE repetida';
        exception when others then assert sqlerrm like '%ya tiene una CLABE%' or sqlerrm like '%otro contrato%', sqlerrm; end;
  begin perform public.assign_clabe(gen_random_uuid(), '002010077777777771'); assert false, 'contrato inexistente';
        exception when others then assert sqlerrm like '%contrato no existe%', sqlerrm; end;
  assert exists (select 1 from public.action_log where action_type = 'clabe_assigned'), 'assign_clabe escribe en action_log (semilla)';
end $$;

-- Contrato nuevo en borrador: assign_clabe valida formato y unicidad
do $$
declare v_u uuid := 'c1000000-0000-4000-8000-000000000008'; v_i uuid := 'd1000000-0000-4000-8000-000000000001'; v_k uuid;
begin
  select id into v_u from public.unidades where estado in ('vacia', 'en_colocacion') limit 1;
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
  values (v_u, v_i, 5000, 5000, 1, current_date, current_date + 365, 'borrador') returning id into v_k;
  begin perform public.assign_clabe(v_k, '002010077777777772'); assert false, 'dígito inválido'; exception when others then assert sqlerrm like '%no es válida%', sqlerrm; end;
  begin insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado, clabe_referencia)
        values (v_u, v_i, 5000, 5000, 1, current_date, current_date + 365, 'borrador', '002010077777777771');
        assert false, 'insert con CLABE directa'; exception when raise_exception then assert sqlerrm like '%assign_clabe%', sqlerrm; end;
  assert public.assign_clabe(v_k, '002010077777777771', 'mock') = '002010077777777771', 'asigna a contrato en borrador';
  assert (select clabe_proveedor from public.contratos where id = v_k) = 'mock', 'guarda el proveedor';
  delete from public.contratos where id = v_k;
end $$;

-- ============ Escenario propio (no depende de lo que dejaron otras pruebas) ============
-- A: Casa B (vacía en la semilla), 3 cargos abiertos de 10,000 · B: Casa 3, 2 cargos abiertos de 13,000.
create temp table _r (k text primary key, id uuid, clabe text);
do $$
declare v_a uuid; v_b uuid; v_ua uuid; v_ub uuid; i integer; n integer := 0; v_c text;
begin
  select u.id into v_ua from public.unidades u join public.propiedades p on p.id = u.propiedad_id where u.identificador = 'Casa B';
  select u.id into v_ub from public.unidades u where u.identificador = 'Casa 3' limit 1;
  assert v_ua is not null and v_ub is not null, 'unidades de la semilla';
  update public.contratos set estado = 'terminado' where unidad_id in (v_ua, v_ub) and estado = 'activo';
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
  values (v_ua, 'd1000000-0000-4000-8000-000000000001', 10000, 10000, 5, current_date - 150, current_date + 200, 'activo') returning id into v_a;
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
  values (v_ub, 'd1000000-0000-4000-8000-000000000002', 13000, 13000, 5, current_date - 150, current_date + 200, 'activo') returning id into v_b;
  for i in 0..2 loop
    insert into public.cargos (contrato_id, periodo, monto, vence)
    values (v_a, (date_trunc('month', current_date) - make_interval(months => 2 - i))::date, 10000, (date_trunc('month', current_date) - make_interval(months => 2 - i))::date + 4);
  end loop;
  for i in 1..2 loop
    insert into public.cargos (contrato_id, periodo, monto, vence)
    values (v_b, (date_trunc('month', current_date) - make_interval(months => 2 - i))::date, 13000, (date_trunc('month', current_date) - make_interval(months => 2 - i))::date + 4);
  end loop;
  v_c := '999002' || '00000000001'; perform public.assign_clabe(v_a, v_c || public.calcular_digito_clabe(v_c)::text, 'mock');
  v_c := '999002' || '00000000002'; perform public.assign_clabe(v_b, v_c || public.calcular_digito_clabe(v_c)::text, 'mock');
  insert into _r select 'A', id, clabe_referencia from public.contratos where id = v_a;
  insert into _r select 'B', id, clabe_referencia from public.contratos where id = v_b;
end $$;

-- ============ Webhook: SPEI parcial, duplicado, completo, excedente ============
do $$
declare
  k5 text; r jsonb; v_m1 uuid; v_m0 uuid; v_p1 numeric; v_n_log integer;
begin
  select clabe into k5 from _r where k = 'A';
  select id into v_m1 from public.cargos where contrato_id = (select id from _r where k = 'A') and estado <> 'pagado' order by vence limit 1;  -- el más antiguo (FIFO)
  assert (select count(*) from public.cargos where contrato_id = (select id from _r where k = 'A') and estado <> 'pagado') = 3, 'A: 3 cargos abiertos';

  -- 1) pago parcial
  r := public.receive_payment_webhook(k5, 5000, 'MOCK-0001', 'spei', null, '{"ordenante":"Inquilino"}');
  assert r->>'resultado' = 'parcial', 'parcial: ' || r::text;
  assert (r->>'aplicado')::numeric = 5000 and (r->>'excedente')::numeric = 0, 'parcial: aplicado 5,000';
  assert (select coalesce(sum(monto), 0) from public.pagos where cargo_id = v_m1) = 5000, 'parcial: pago en el cargo más antiguo';
  assert (select estado from public.cargos where id = v_m1) in ('parcial', 'vencido'), 'el cargo sigue abierto (parcial; vencido manda si ya venció)';
  assert exists (select 1 from public.pagos where cargo_id = v_m1 and origen = 'webhook' and referencia = 'MOCK-0001' and metodo = 'spei'), 'pago con origen webhook y referencia';

  -- 2) el mismo evento otra vez: no duplica
  r := public.receive_payment_webhook(k5, 5000, 'MOCK-0001', 'spei');
  assert (r->>'duplicado')::boolean and r->>'resultado' = 'parcial', 'duplicado devuelve el mismo resultado';
  assert (select count(*) from public.pagos where referencia = 'MOCK-0001') = 1, 'duplicado no crea otro pago';
  assert (select count(*) from public.eventos_pago where referencia = 'MOCK-0001') = 1, 'un solo evento';

  -- 3) completa el cargo
  select c.monto - 5000 into v_p1 from public.cargos c where c.id = v_m1;
  r := public.receive_payment_webhook(k5, v_p1, 'MOCK-0002', 'spei');
  assert r->>'resultado' = 'conciliado', 'conciliado: ' || r::text;
  assert (select estado from public.cargos where id = v_m1) = 'pagado', 'el cargo queda pagado';

  -- 4) excedente: paga otro cargo completo y sobra
  select count(*) into v_n_log from public.pagos_pendientes;
  r := public.receive_payment_webhook(k5, 100000, 'MOCK-0003', 'spei');   -- cubre los 2 cargos restantes (20,000) y sobra
  assert r->>'resultado' = 'excedente', 'excedente: ' || r::text;
  assert (r->>'excedente')::numeric > 0, 'hay monto excedente';
  assert (select count(*) from public.pagos_pendientes) = v_n_log + 1, 'el excedente queda como pendiente';
  assert not exists (select 1 from public.cargos where contrato_id = (select id from _r where k = 'A') and estado <> 'pagado'), 'FIFO: todos los cargos del contrato pagados';
  assert (select tipo from public.pagos_pendientes where referencia = 'MOCK-0003') = 'excedente', 'tipo excedente';

  -- 5) validaciones
  begin perform public.receive_payment_webhook(k5, 0, 'MOCK-X', 'spei'); assert false, 'monto 0'; exception when others then assert sqlerrm like '%mayor a 0%', sqlerrm; end;
  begin perform public.receive_payment_webhook(k5, 10, '  ', 'spei'); assert false, 'sin referencia'; exception when others then assert sqlerrm like '%referencia es obligatoria%', sqlerrm; end;
  begin perform public.receive_payment_webhook('123', 10, 'MOCK-X', 'spei'); assert false, 'CLABE corta'; exception when others then assert sqlerrm like '%18 dígitos%', sqlerrm; end;
  begin perform public.receive_payment_webhook(k5, 10, 'MOCK-X', 'spei', current_date + 2); assert false, 'fecha futura'; exception when others then assert sqlerrm like '%futura%', sqlerrm; end;
  assert not exists (select 1 from public.eventos_pago where referencia = 'MOCK-X'), 'una validación fallida no deja evento a medias';

  -- el evento y los pagos quedan en action_log
  assert exists (select 1 from public.action_log where action_type = 'payment_registered' and payload->>'referencia' = 'MOCK-0001' and payload->>'origen' = 'webhook'), 'payment_registered (webhook) en action_log';
  assert exists (select 1 from public.action_log where action_type = 'payment_unmatched' and payload->>'referencia' = 'MOCK-0003'), 'excedente en action_log';
end $$;

-- ============ Webhook: sin match ============
do $$
declare r jsonb; v_pagos bigint; v_p record;
begin
  select count(*) into v_pagos from public.pagos;
  r := public.receive_payment_webhook('999001000000007771', 3200, 'MOCK-SIN-1', 'spei', null, '{"ordenante":"Desconocido"}');
  assert r->>'resultado' = 'sin_match', 'sin match: ' || r::text;
  assert (select count(*) from public.pagos) = v_pagos, 'sin match NO crea pagos';
  select * into v_p from public.pagos_pendientes where referencia = 'MOCK-SIN-1';
  assert v_p.tipo = 'sin_match' and v_p.estado = 'pendiente' and v_p.monto = 3200 and v_p.contrato_id is null, 'pendiente de conciliación creado';
  assert (public.receive_payment_webhook('999001000000007771', 3200, 'MOCK-SIN-1', 'spei')->>'duplicado')::boolean, 'idempotente también sin match';
  -- un contrato terminado/borrador con CLABE tampoco concilia (solo contratos activos)
  assert (select count(*) from public.pagos_pendientes where referencia = 'MOCK-SIN-1') = 1, 'un solo pendiente';
end $$;

-- ============ mark_charge_paid ============
do $$
declare v_c uuid; v_saldo numeric; r jsonb;
begin
  select ca.id into v_c from public.cargos ca where ca.contrato_id = (select id from _r where k = 'B') and ca.estado <> 'pagado' order by ca.vence limit 1;
  assert v_c is not null, 'Depto 201 tiene un cargo abierto';
  select ca.monto - coalesce((select sum(monto) from public.pagos where cargo_id = ca.id), 0) into v_saldo from public.cargos ca where ca.id = v_c;
  r := public.mark_charge_paid(v_c, 1000, 'REF-MCP-1', 'spei');
  assert r->>'resultado' in ('parcial', 'conciliado'), 'aplica el pago: ' || r::text;
  assert (select coalesce(sum(monto), 0) from public.pagos where cargo_id = v_c and referencia = 'REF-MCP-1') = 1000, 'pago de 1,000';
  assert (public.mark_charge_paid(v_c, 1000, 'REF-MCP-1', 'spei')->>'duplicado')::boolean, 'misma referencia en el mismo cargo: idempotente';
  assert (select count(*) from public.pagos where referencia = 'REF-MCP-1') = 1, 'sin duplicado';
  -- excedente: manda más que el saldo
  r := public.mark_charge_paid(v_c, v_saldo + 400, 'REF-MCP-2', 'spei');
  assert r->>'resultado' = 'excedente' and (r->>'excedente')::numeric = 400 + 1000, 'excedente sobre el saldo: ' || r::text;
  assert (select estado from public.cargos where id = v_c) = 'pagado', 'el cargo queda pagado';
  assert exists (select 1 from public.pagos_pendientes where referencia = 'REF-MCP-2' and tipo = 'excedente' and monto = 1400), 'excedente pendiente';
  begin perform public.mark_charge_paid(v_c, 10, null, 'spei'); assert false, 'sin referencia'; exception when others then assert sqlerrm like '%referencia%', sqlerrm; end;
  begin perform public.mark_charge_paid(gen_random_uuid(), 10, 'x', 'spei'); assert false, 'cargo inexistente'; exception when others then assert sqlerrm like '%cargo no existe%', sqlerrm; end;
end $$;

-- ============ Comprobante en efectivo: por verificar → confirmar / rechazar ============
do $$
declare
  v_c uuid; v_pend uuid; v_pend2 uuid; v_pago uuid; v_antes numeric; v_estado_antes public.estado_cargo;
begin
  -- un cargo con saldo (Casa 1, este mes si está abierto; si no, el del mes pasado del Depto 201)
  select ca.id into v_c from public.cargos ca where ca.contrato_id = (select id from _r where k = 'B') and ca.estado <> 'pagado' order by ca.vence desc limit 1;
  assert v_c is not null, 'hay un cargo con saldo ≥ 3,000';
  select estado into v_estado_antes from public.cargos where id = v_c;
  select coalesce(sum(monto), 0) into v_antes from public.pagos where cargo_id = v_c;

  v_pend := public.submit_payment_proof(v_c, 3000, current_date, 'efectivo', 'unidad/pagos/recibo.png', 'Dejó el efectivo en la oficina');
  assert (select estado from public.pagos_pendientes where id = v_pend) = 'pendiente', 'el comprobante queda por verificar';
  assert (select estado from public.cargos where id = v_c) = v_estado_antes, 'el cargo NO cambia mientras está por verificar';
  assert (select coalesce(sum(monto), 0) from public.pagos where cargo_id = v_c) = v_antes, 'no hay pago todavía';
  begin perform public.submit_payment_proof(v_c, 3000, current_date, 'efectivo', null); assert false, 'sin archivo'; exception when others then assert sqlerrm like '%Adjunta el comprobante%', sqlerrm; end;
  begin perform public.submit_payment_proof(v_c, 99999999, current_date, 'efectivo', 'x.png'); assert false, 'excede'; exception when others then assert sqlerrm like '%excede el saldo%', sqlerrm; end;
  begin perform public.submit_payment_proof(v_c, 100, current_date + 1, 'efectivo', 'x.png'); assert false, 'futura'; exception when others then assert sqlerrm like '%futura%', sqlerrm; end;
  begin perform public.delete_charge(v_c); assert false, 'cargo con comprobante'; exception when others then assert sqlerrm like '%no se puede eliminar%', sqlerrm; end;

  -- confirmar
  v_pago := public.confirm_payment_proof(v_pend);
  assert (select estado from public.pagos_pendientes where id = v_pend) = 'confirmado', 'confirmado';
  assert (select pago_id from public.pagos_pendientes where id = v_pend) = v_pago, 'enlaza el pago';
  assert (select comprobante_path from public.pagos where id = v_pago) = 'unidad/pagos/recibo.png', 'el pago conserva el comprobante';
  assert (select origen from public.pagos where id = v_pago) = 'comprobante' and (select metodo from public.pagos where id = v_pago) = 'efectivo', 'origen comprobante, método efectivo';
  assert (select coalesce(sum(monto), 0) from public.pagos where cargo_id = v_c) = v_antes + 3000, 'el pago suma al cargo';
  assert exists (select 1 from public.action_log where action_type = 'payment_proof_confirmed' and payload->>'pendiente_id' = v_pend::text and approved_by is not null), 'action_log registra quién confirmó (approved_by)';
  begin perform public.confirm_payment_proof(v_pend); assert false, 'doble confirmación'; exception when others then assert sqlerrm like '%ya fue resuelto%', sqlerrm; end;
  begin perform public.reject_payment_proof(v_pend, 'x'); assert false, 'rechazo tras confirmar'; exception when others then assert sqlerrm like '%ya fue resuelto%', sqlerrm; end;

  -- rechazar (exige motivo)
  v_pend2 := public.submit_payment_proof(v_c, 500, current_date, 'deposito', 'unidad/pagos/borroso.png');
  begin perform public.reject_payment_proof(v_pend2, '  '); assert false, 'sin motivo'; exception when others then assert sqlerrm like '%motivo%', sqlerrm; end;
  perform public.reject_payment_proof(v_pend2, 'La foto no se lee');
  assert (select estado from public.pagos_pendientes where id = v_pend2) = 'rechazado', 'rechazado';
  assert (select motivo from public.pagos_pendientes where id = v_pend2) = 'La foto no se lee', 'guarda el motivo';
  assert (select coalesce(sum(monto), 0) from public.pagos where cargo_id = v_c) = v_antes + 3000, 'rechazar no crea pagos';
  assert exists (select 1 from public.action_log where action_type = 'payment_proof_rejected' and payload->>'pendiente_id' = v_pend2::text and approved_by is not null), 'action_log registra quién rechazó';

  -- si el saldo ya no alcanza, no se confirma (se protege el cargo)
  v_pend2 := public.submit_payment_proof(v_c, 100, current_date, 'efectivo', 'unidad/pagos/otro.png');
  perform public.register_payment(v_c, (select monto - coalesce((select sum(p.monto) from public.pagos p where p.cargo_id = v_c), 0) from public.cargos where id = v_c), current_date, 'spei');
  begin perform public.confirm_payment_proof(v_pend2); assert false, 'sin saldo'; exception when others then assert sqlerrm like '%saldo suficiente%', sqlerrm; end;
  assert (select estado from public.pagos_pendientes where id = v_pend2) = 'pendiente', 'sigue pendiente (se puede rechazar)';
end $$;

-- ============ Conciliación manual de pendientes ============
do $$
declare v_pend uuid; v_c uuid; v_c2 uuid; r jsonb; v_b uuid := (select id from _r where k = 'B');
begin
  insert into public.cargos (contrato_id, periodo, monto, vence) values (v_b, (date_trunc('month', current_date) - interval '4 months')::date, 800, (date_trunc('month', current_date) - interval '4 months')::date + 4) returning id into v_c;
  insert into public.cargos (contrato_id, periodo, monto, vence) values (v_b, (date_trunc('month', current_date) - interval '3 months')::date, 5000, (date_trunc('month', current_date) - interval '3 months')::date + 4) returning id into v_c2;
  -- un depósito sin match por MENOS que el saldo: se aplica completo
  perform public.receive_payment_webhook('999001000000006661', 700, 'MOCK-SIN-2', 'spei');
  select id into v_pend from public.pagos_pendientes where referencia = 'MOCK-SIN-2';
  r := public.assign_pending_payment(v_pend, v_c);
  assert (r->>'aplicado')::numeric = 700 and (r->>'resto')::numeric = 0, 'asignado completo: ' || r::text;
  assert (select estado from public.pagos_pendientes where id = v_pend) = 'asignado' and (select pago_id from public.pagos_pendientes where id = v_pend) is not null, 'queda asignado con su pago';
  assert (select origen from public.pagos where id = (select pago_id from public.pagos_pendientes where id = v_pend)) = 'conciliacion', 'origen conciliacion';
  begin perform public.assign_pending_payment(v_pend, v_c); assert false, 'doble asignación'; exception when others then assert sqlerrm like '%ya fue resuelto%', sqlerrm; end;
  -- por MÁS que el saldo: aplica el saldo y deja el resto pendiente
  perform public.receive_payment_webhook('999001000000006661', 9999999, 'MOCK-SIN-3', 'spei');
  select id into v_pend from public.pagos_pendientes where referencia = 'MOCK-SIN-3';
  v_c := v_c2;
  if v_c is not null then
    r := public.assign_pending_payment(v_pend, v_c);
    assert (r->>'resto')::numeric > 0 and (select estado from public.pagos_pendientes where id = v_pend) = 'pendiente', 'el resto sigue pendiente';
    assert (select estado from public.cargos where id = v_c) = 'pagado', 'el cargo queda pagado';
  end if;
  -- descartar exige motivo
  begin perform public.discard_pending_payment(v_pend, ''); assert false, 'sin motivo'; exception when others then assert sqlerrm like '%motivo%', sqlerrm; end;
  perform public.discard_pending_payment(v_pend, 'Devuelto al ordenante');
  assert (select estado from public.pagos_pendientes where id = v_pend) = 'descartado', 'descartado';
  assert exists (select 1 from public.action_log where action_type = 'pending_payment_discarded' and payload->>'pendiente_id' = v_pend::text), 'descartar queda en action_log';
  begin perform public.assign_pending_payment(gen_random_uuid(), v_c); assert false, 'inexistente'; exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  -- asignar un pendiente a un cargo ya pagado
  select ca.id into v_c from public.cargos ca where ca.estado = 'pagado' limit 1;
  perform public.receive_payment_webhook('999001000000006661', 50, 'MOCK-SIN-4', 'spei');
  begin perform public.assign_pending_payment((select id from public.pagos_pendientes where referencia = 'MOCK-SIN-4'), v_c); assert false, 'cargo pagado';
        exception when others then assert sqlerrm like '%no tiene saldo%', sqlerrm; end;
end $$;

-- ============ Permisos ============
-- Admin autenticado: sí; propietario: no; anon: no; service_role: webhook/assign/mark sí, decisiones humanas no; agent: nada
do $$
declare v_pend uuid; v_c uuid; r jsonb; v_pago_ya bigint;
begin
  select ca.id into v_c from public.cargos ca where ca.estado <> 'pagado' order by ca.vence limit 1;
  if v_c is null then   -- si ya no queda ninguno, genera el cargo de otro contrato para poder probar permisos
    select ca.id into v_c from public.cargos ca order by ca.created_at limit 1;
  end if;
  select id into v_pend from public.pagos_pendientes where estado = 'pendiente' and tipo in ('sin_match', 'excedente') order by created_at limit 1;
  assert v_pend is not null, 'hay un pendiente para probar permisos';

  -- propietaria
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.pagos_pendientes) = 0 and (select count(*) from public.eventos_pago) = 0, 'el propietario no ve pendientes ni eventos';
  begin perform public.receive_payment_webhook('999001000000006661', 10, 'MOCK-PERM-1'); assert false, 'propietario webhook'; exception when insufficient_privilege then null; end;
  begin perform public.assign_clabe('e1000000-0000-4000-8000-000000000001', '002010077777777771'); assert false, 'propietario assign'; exception when insufficient_privilege then null; end;
  begin perform public.confirm_payment_proof(v_pend); assert false, 'propietario confirma'; exception when insufficient_privilege then null; end;
  begin perform public.mark_charge_paid(v_c, 10, 'MOCK-PERM-2'); assert false, 'propietario mark'; exception when insufficient_privilege then null; end;
  reset role;

  -- admin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.pagos_pendientes) > 0 and (select count(*) from public.eventos_pago) > 0, 'el admin ve pendientes y eventos';
  r := public.receive_payment_webhook('999001000000005551', 10, 'MOCK-PERM-3');
  assert r->>'resultado' = 'sin_match', 'admin puede simular un webhook';
  assert (select actor_type::text from public.action_log where action_type = 'payment_unmatched' and payload->>'referencia' = 'MOCK-PERM-3') = 'human', 'actor humano';
  begin insert into public.pagos_pendientes (tipo, monto, creado_por) values ('sin_match', 10, 'x'); assert false, 'insert directo'; exception when insufficient_privilege then null; end;
  begin update public.pagos_pendientes set estado = 'descartado'; assert false, 'update directo'; exception when insufficient_privilege then null; end;
  begin delete from public.eventos_pago; assert false, 'delete directo'; exception when insufficient_privilege then null; end;
  reset role;

  -- service_role (servidor de la app / endpoint del webhook)
  set local role service_role;
  r := public.receive_payment_webhook('999001000000005551', 10, 'MOCK-PERM-4', 'spei', null, '{}', 'webhook-prueba');
  assert r->>'resultado' = 'sin_match', 'service_role procesa el webhook';
  begin perform public.confirm_payment_proof(gen_random_uuid()); assert false, 'sistema confirma'; exception when insufficient_privilege then null; end;
  begin perform public.assign_pending_payment(v_pend, v_c); assert false, 'sistema concilia'; exception when insufficient_privilege then null; end;
  begin perform public.discard_pending_payment(v_pend, 'x'); assert false, 'sistema descarta'; exception when insufficient_privilege then null; end;
  begin perform public.reject_payment_proof(gen_random_uuid(), 'x'); assert false, 'sistema rechaza'; exception when insufficient_privilege then null; end;
  begin perform public.submit_payment_proof(v_c, 1, current_date, 'efectivo', 'x'); assert false, 'sistema sube comprobante'; exception when insufficient_privilege then null; end;
  begin insert into public.pagos_pendientes (tipo, monto, creado_por) values ('sin_match', 10, 'x'); assert false, 'insert directo'; exception when insufficient_privilege then null; end;
  begin update public.eventos_pago set monto = 1; assert false, 'update directo'; exception when insufficient_privilege then null; end;
  reset role;
  assert (select actor_id from public.action_log where action_type = 'payment_unmatched' and payload->>'referencia' = 'MOCK-PERM-4') = 'system:webhook-prueba', 'actor del sistema con etiqueta';
  assert (select actor_type::text from public.action_log where action_type = 'payment_unmatched' and payload->>'referencia' = 'MOCK-PERM-4') = 'agent', 'el sistema se registra como agent';

  -- anon
  set local role anon;
  begin perform public.receive_payment_webhook('999001000000005551', 10, 'MOCK-PERM-5'); assert false, 'anon'; exception when insufficient_privilege then null; end;
  reset role;
end $$;

-- Rol agent: no ejecuta ninguna función de cobranza (el barrido de funciones.sql solo permite create_incident)
do $$
declare f record;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('assign_clabe', 'mark_charge_paid', 'receive_payment_webhook', 'submit_payment_proof',
              'confirm_payment_proof', 'reject_payment_proof', 'assign_pending_payment', 'discard_pending_payment', 'aplicar_pago_interno', 'clabe_valida', 'calcular_digito_clabe') loop
    assert not has_function_privilege('agent', f.oid, 'execute'), format('agent no ejecuta %s', f.proname);
    assert not has_function_privilege('anon', f.oid, 'execute'), format('anon no ejecuta %s', f.proname);
  end loop;
  assert not has_function_privilege('authenticated', 'public.aplicar_pago_interno(uuid, numeric, date, public.metodo_pago, text, text, text, public.actor_tipo, text, numeric)', 'execute'), 'aplicar_pago_interno es interna';
  assert not has_function_privilege('service_role', 'public.trg_contratos_clabe()', 'execute'), 'trigger interno';
  assert not has_table_privilege('agent', 'public.pagos_pendientes', 'select') and not has_table_privilege('agent', 'public.eventos_pago', 'select'), 'agent no lee las tablas nuevas';
end $$;

-- Sesión de agente real (session_user = agent): rechazada
set session authorization agent;
do $$
begin
  begin perform public.receive_payment_webhook('999001000000005551', 10, 'MOCK-AGENT-1'); assert false, 'agent webhook'; exception when insufficient_privilege then null; end;
  begin perform public.mark_charge_paid(gen_random_uuid(), 10, 'x'); assert false, 'agent mark'; exception when insufficient_privilege then null; end;
end $$;
reset session authorization;

-- Un contrato terminado conserva su CLABE pero deja de conciliar (cae en sin_match)
do $$
declare v_k uuid; v_clabe text; r jsonb;
begin
  select co.id, co.clabe_referencia into v_k, v_clabe from public.contratos co where co.estado = 'activo' and co.id = 'e1000000-0000-4000-8000-000000000002';
  update public.contratos set estado = 'terminado' where id = v_k;
  r := public.receive_payment_webhook(v_clabe, 100, 'MOCK-TERMINADO-1');
  assert r->>'resultado' = 'sin_match', 'contrato terminado ya no concilia: ' || r::text;
  update public.contratos set estado = 'activo' where id = v_k;
end $$;
