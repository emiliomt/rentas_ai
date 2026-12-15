-- Pruebas de RLS, triggers y restricciones. Se ejecuta DESPUÉS de migraciones + seed.
-- Cada bloque falla con ASSERT/excepción; psql corre con ON_ERROR_STOP=1.
-- Identidades del seed:  admin f…01 · María (P1) f…02 · Jorge (P2) f…03 · Laura (P3) f…04

-- ============ Datos de apoyo para storage (como superusuario) ============
insert into storage.objects (bucket_id, name) values
  ('comprobantes', 'c1000000-0000-4000-8000-000000000001/pagos/a.jpg'),    -- comprobante de pago, unidad de María
  ('comprobantes', 'c1000000-0000-4000-8000-000000000001/gastos/g.jpg'),   -- comprobante de gasto, unidad de María
  ('comprobantes', 'c1000000-0000-4000-8000-000000000005/gastos/h.jpg'),   -- comprobante de gasto, unidad de Jorge
  ('comprobantes', 'c1000000-0000-4000-8000-000000000005/pagos/b.jpg'),    -- comprobante de pago, unidad de Jorge
  ('comprobantes', 'no-es-uuid/x.jpg'),
  ('contratos',    'c1000000-0000-4000-8000-000000000001/contrato.pdf'),   -- contrato de María
  ('incidencias',  'c1000000-0000-4000-8000-000000000001/foto.jpg'),       -- foto de María
  ('incidencias',  'c1000000-0000-4000-8000-000000000005/foto.jpg'),       -- foto de Jorge
  ('inquilinos',   'd1000000-0000-4000-8000-000000000001/aval.pdf');

-- ============ Propietario María (P1) ============
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;

  assert (select count(*) from public.propietarios) = 1,  'María debe ver solo su registro de propietario';
  assert (select count(*) from public.propiedades)  = 2,  'María: 2 propiedades (Colotlán, Casa Cumbres)';
  assert (select count(*) from public.unidades)     = 4,  'María: 4 unidades';
  assert (select count(*) from public.contratos)    = 3,  'María: 3 contratos';
  assert (select count(*) from public.cargos)       = 9,  'María: 9 cargos (3 contratos × 3 meses)';
  assert (select count(*) from public.gastos)       = 3,  'María: 3 gastos (incluye el no cobrable)';
  assert (select count(*) from public.incidencias)  = 1,  'María: 1 incidencia';
  assert (select count(*) from public.pagos) > 0,         'María ve pagos de sus inquilinos';
  assert (select count(*) from public.pagos p join public.cargos c on c.id = p.cargo_id
            join public.contratos k on k.id = c.contrato_id
           where k.unidad_id in ('c1000000-0000-4000-8000-000000000005')) = 0, 'María no ve pagos de Torre MTY';
  assert (select count(*) from public.liquidaciones) = 1, 'María ve su liquidación pagada';
  assert (select count(*) from public.portal_contratos) = 3, 'portal_contratos: solo los suyos';
  assert (select min(inquilino_nombre) from public.portal_contratos) like '[FICTICIO]%', 'portal expone nombre del inquilino';

  -- Tablas internas: sin acceso
  assert (select count(*) from public.inquilinos)        = 0, 'María no puede leer inquilinos (datos personales/aval)';
  assert (select count(*) from public.configuracion)     = 0, 'María no lee configuración';
  assert (select count(*) from public.recordatorios_log) = 0, 'María no lee recordatorios';
  assert (select count(*) from public.profiles)          = 1, 'María solo ve su propio perfil';

  -- Solo lectura
  begin
    insert into public.gastos (unidad_id, concepto, categoria, monto, fecha)
    values ('c1000000-0000-4000-8000-000000000001', 'intento', 'otro', 1, current_date);
    assert false, 'María no debió poder insertar gastos';
  exception when insufficient_privilege then null; end;

  declare n int;
  begin
    update public.propietarios set comision_pct = 0; get diagnostics n = row_count;
    assert n = 0, 'María no debió poder cambiar su comisión';
    begin delete from public.pagos; assert false, 'María no debió poder borrar pagos';
    exception when insufficient_privilege then null; end;
    update public.profiles set rol = 'admin'; get diagnostics n = row_count;
    assert n = 0, 'María no debió poder auto-promoverse a admin';
  end;

  -- Storage: solo comprobantes de GASTOS y fotos de incidencias de sus unidades
  assert (select count(*) from storage.objects where bucket_id = 'comprobantes') = 1, 'María ve solo el comprobante de gasto de su unidad';
  assert (select name from storage.objects where bucket_id = 'comprobantes') like '%/gastos/g.jpg', 'y no el comprobante de pago del inquilino';
  assert (select count(*) from storage.objects where bucket_id = 'incidencias')  = 1, 'María ve solo la foto de su unidad';
  assert (select count(*) from storage.objects where bucket_id = 'contratos')    = 0, 'María no lee el PDF del contrato (datos del inquilino)';
  assert (select count(*) from storage.objects where bucket_id = 'inquilinos')   = 0, 'María no ve el bucket inquilinos';

  reset role;
end $$;

-- ============ Propietario Jorge (P2) ============
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  set local role authenticated;

  assert (select count(*) from public.propiedades) = 1, 'Jorge: 1 propiedad';
  assert (select count(*) from public.unidades)    = 2, 'Jorge: 2 unidades (Torre MTY)';
  assert (select count(*) from public.gastos)      = 3, 'Jorge: 3 gastos';
  assert (select count(*) from public.liquidaciones) = 0, 'Jorge no ve su liquidación en borrador';
  assert (select count(*) from public.portal_contratos) = 2, 'Jorge: 2 contratos en portal';
  assert (select count(*) from storage.objects where bucket_id = 'comprobantes') = 1, 'Jorge ve solo el comprobante de gasto de su unidad';
  assert (select count(*) from storage.objects where bucket_id in ('contratos', 'inquilinos')) = 0, 'Jorge no lee contratos ni avales';

  reset role;
end $$;

-- ============ Anónimo ============
do $$
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin perform count(*) from public.propietarios; assert false, 'anon no debe leer propietarios';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.portal_contratos; assert false, 'anon no debe leer portal_contratos';
  exception when insufficient_privilege then null; end;
  begin perform public.actualizar_estados_cargos(); assert false, 'anon no debe ejecutar el cron';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;

-- ============ Admin ============
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;

  assert (select count(*) from public.propietarios)  = 3, 'admin: 3 propietarios';
  assert (select count(*) from public.propiedades)   = 4, 'admin: 4 propiedades';
  assert (select count(*) from public.unidades)      = 8, 'admin: 8 unidades';
  assert (select count(*) from public.inquilinos)    = 6, 'admin: 6 inquilinos';
  assert (select count(*) from public.contratos)     = 6, 'admin: 6 contratos';
  assert (select count(*) from public.liquidaciones) = 3, 'admin ve la pagada y 2 borradores';
  assert (select count(*) from storage.objects)      = 9, 'admin ve todos los archivos';

  -- Un cliente (ni siquiera admin) no ejecuta funciones de cron: solo service_role
  begin perform public.actualizar_estados_cargos(); assert false, 'admin vía API no debe ejecutar el cron';
  exception when insufficient_privilege then null; end;

  reset role;
end $$;

-- ============ Liquidación demo: números esperados ============
do $$
declare p1 public.liquidaciones; p2 public.liquidaciones; p3 public.liquidaciones;
begin
  select * into p1 from public.liquidaciones where propietario_id = 'a1000000-0000-4000-8000-000000000001';
  select * into p2 from public.liquidaciones where propietario_id = 'a1000000-0000-4000-8000-000000000002';
  select * into p3 from public.liquidaciones where propietario_id = 'a1000000-0000-4000-8000-000000000003';
  assert p1.rentas_cobradas = 30500.00 and p1.comision = 1525.00 and p1.gastos = 6050.00 and p1.neto = 22925.00,
    format('P1 liquidación inesperada: %s/%s/%s/%s', p1.rentas_cobradas, p1.comision, p1.gastos, p1.neto);
  assert p2.rentas_cobradas = 23500.00 and p2.comision = 1057.50 and p2.gastos = 780.00 and p2.neto = 21662.50,
    format('P2 liquidación inesperada: %s/%s/%s/%s', p2.rentas_cobradas, p2.comision, p2.gastos, p2.neto);
  assert p3.rentas_cobradas = 13000.00 and p3.comision = 650.00 and p3.gastos = 0 and p3.neto = 12350.00,
    format('P3 liquidación inesperada: %s/%s/%s/%s', p3.rentas_cobradas, p3.comision, p3.gastos, p3.neto);
  assert p1.estado = 'pagada' and p2.estado = 'borrador' and p3.estado = 'borrador', 'estados de liquidaciones demo';
end $$;

-- ============ Estados de cargo ============
do $$
declare m1 date := (date_trunc('month', current_date) - interval '1 month')::date;
        m2 date := (date_trunc('month', current_date) - interval '2 months')::date;
begin
  assert not exists (select 1 from public.cargos where periodo = m2 and estado <> 'pagado'), 'hace 2 meses todo pagado';
  assert (select estado from public.cargos where contrato_id = 'e1000000-0000-4000-8000-000000000005' and periodo = m1) = 'vencido',
    'Depto 102 (sin pago) vencido';
  assert (select estado from public.cargos where contrato_id = 'e1000000-0000-4000-8000-000000000006' and periodo = m1) = 'vencido',
    'Depto 201 (parcial pasado de plazo) vencido';
  assert (select count(*) from public.cargos where periodo = m1 and estado = 'pagado') = 4, 'mes pasado: 4 pagados';
end $$;

-- pagar → pagado; borrar el pago → vuelve a vencido; el cron diario es idempotente
do $$
declare cid uuid; n int;
begin
  select id into cid from public.cargos
   where contrato_id = 'e1000000-0000-4000-8000-000000000005'
     and periodo = (date_trunc('month', current_date) - interval '1 month')::date;
  insert into public.pagos (cargo_id, monto, fecha, metodo) values (cid, 11500, current_date, 'spei');
  assert (select estado from public.cargos where id = cid) = 'pagado', 'pago completo → pagado';
  delete from public.pagos where cargo_id = cid;
  assert (select estado from public.cargos where id = cid) = 'vencido', 'sin pagos y fuera de plazo → vencido';

  update public.cargos set estado = 'pendiente' where id = cid;   -- simula estado atrasado
  select public.actualizar_estados_cargos() into n;
  assert n >= 1 and (select estado from public.cargos where id = cid) = 'vencido', 'cron lo marca vencido';
  select public.actualizar_estados_cargos() into n;
  assert n = 0, 'segunda corrida no cambia nada';
end $$;

-- función pura
do $$
begin
  assert public.calcular_estado_cargo(1000, 0,    '2026-03-05', 3, '2026-03-08') = 'pendiente', 'día de gracia final: aún pendiente';
  assert public.calcular_estado_cargo(1000, 0,    '2026-03-05', 3, '2026-03-09') = 'vencido',   'pasada la gracia: vencido';
  assert public.calcular_estado_cargo(1000, 400,  '2026-03-05', 3, '2026-03-06') = 'parcial',   'parcial en plazo';
  assert public.calcular_estado_cargo(1000, 1000, '2026-03-05', 3, '2026-04-30') = 'pagado',    'pagado gana a vencido';
end $$;

-- ============ Restricciones ============
do $$
begin
  -- una unidad, un contrato activo
  begin
    insert into public.contratos (unidad_id, inquilino_id, renta_mensual, dia_pago, fecha_inicio, fecha_fin, estado)
    values ('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000006', 1000, 1, current_date, current_date + 30, 'activo');
    assert false, 'no debe permitir 2 contratos activos en la misma unidad';
  exception when unique_violation then null; end;

  -- cargo único por contrato y periodo (generación idempotente)
  begin
    insert into public.cargos (contrato_id, periodo, monto, vence)
    values ('e1000000-0000-4000-8000-000000000001', date_trunc('month', current_date)::date, 8500, current_date);
    assert false, 'no debe duplicar cargos';
  exception when unique_violation then null; end;

  -- día de pago 1–28, CLABE de 18 dígitos, comisión 0–100
  begin update public.contratos set dia_pago = 31 where id = 'e1000000-0000-4000-8000-000000000001';
        assert false, 'día de pago 31 inválido'; exception when check_violation then null; end;
  begin update public.propietarios set clabe = '123' where id = 'a1000000-0000-4000-8000-000000000001';
        assert false, 'CLABE corta inválida'; exception when check_violation then null; end;
  begin update public.propietarios set comision_pct = 101 where id = 'a1000000-0000-4000-8000-000000000001';
        assert false, 'comisión > 100 inválida'; exception when check_violation then null; end;

  -- liquidación: neto debe cuadrar; una por propietario/periodo
  begin
    insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, neto)
    values ('a1000000-0000-4000-8000-000000000001', '2020-01-01', 1000, 5, 50, 0, 999);
    assert false, 'neto inconsistente debe fallar';
  exception when check_violation then null; end;
  begin
    insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, neto)
    select propietario_id, periodo, 0, 5, 0, 0, 0 from public.liquidaciones limit 1;
    assert false, 'liquidación duplicada debe fallar';
  exception when unique_violation then null; end;
end $$;

-- ============ Congelamiento tras liquidación pagada ============
do $$
begin
  begin update public.pagos set monto = 1 where liquidacion_id is not null;
        assert false, 'pago liquidado no se edita'; exception when check_violation then null; end;
  begin delete from public.pagos where liquidacion_id is not null;
        assert false, 'pago liquidado no se borra'; exception when check_violation then null; end;
  begin update public.gastos set monto = 1 where liquidacion_id is not null;
        assert false, 'gasto liquidado no se edita'; exception when check_violation then null; end;
  begin update public.liquidaciones set neto = 0 where estado = 'pagada';
        assert false, 'liquidación pagada no se edita'; exception when check_violation then null; end;
  -- el borrador sí se puede recalcular
  update public.liquidaciones set rentas_cobradas = rentas_cobradas where estado = 'borrador';
end $$;

-- ============ El estado de la unidad sigue al contrato activo ============
do $$
declare u3 constant uuid := 'c1000000-0000-4000-8000-000000000008';  -- Casa B (Saltillo): en colocación, sin contrato
        u8 constant uuid := 'c1000000-0000-4000-8000-000000000003';  -- Casa 3 (Colotlán): mantenimiento
        cid uuid;
begin
  -- borrador no cambia nada
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, dia_pago, fecha_inicio, fecha_fin, estado)
  values (u3, 'd1000000-0000-4000-8000-000000000006', 5000, 1, current_date, current_date + 365, 'borrador')
  returning id into cid;
  assert (select estado from public.unidades where id = u3) = 'en_colocacion', 'borrador no renta la unidad (sigue en colocación)';

  update public.contratos set estado = 'activo' where id = cid;
  assert (select estado from public.unidades where id = u3) = 'rentada', 'activar contrato → rentada';

  update public.contratos set estado = 'terminado' where id = cid;
  assert (select estado from public.unidades where id = u3) = 'vacia', 'terminar contrato → vacía';

  update public.contratos set estado = 'activo' where id = cid;
  delete from public.contratos where id = cid;
  assert (select estado from public.unidades where id = u3) = 'vacia', 'borrar contrato activo → vacía';
  -- la semilla deja Casa B en colocación: se restaura para las pruebas siguientes
  update public.unidades set estado = 'en_colocacion' where id = u3;

  -- mantenimiento sin contrato activo no se toca; con contrato activo pasa a rentada
  insert into public.contratos (unidad_id, inquilino_id, renta_mensual, dia_pago, fecha_inicio, fecha_fin, estado)
  values (u8, 'd1000000-0000-4000-8000-000000000006', 5000, 1, current_date, current_date + 365, 'cancelado')
  returning id into cid;
  assert (select estado from public.unidades where id = u8) = 'mantenimiento', 'cancelado no toca mantenimiento';
  delete from public.contratos where id = cid;
end $$;

-- ============ Pagos no exceden el saldo / resuelta_en de incidencias ============
do $$
declare cid uuid; pid uuid; n int;
begin
  -- Depto 102, mes pasado: cargo 11,500 sin pagos
  select id into cid from public.cargos
   where contrato_id = 'e1000000-0000-4000-8000-000000000005'
     and periodo = (date_trunc('month', current_date) - interval '1 month')::date;
  insert into public.pagos (cargo_id, monto, fecha, metodo) values (cid, 5000, current_date, 'efectivo') returning id into pid;
  begin
    insert into public.pagos (cargo_id, monto, fecha, metodo) values (cid, 6500.01, current_date, 'efectivo');
    assert false, 'un pago que excede el saldo debe fallar';
  exception when check_violation then null; end;
  insert into public.pagos (cargo_id, monto, fecha, metodo) values (cid, 6500, current_date, 'efectivo');
  assert (select estado from public.cargos where id = cid) = 'pagado', 'liquidar el saldo → pagado';
  -- subir el monto de un pago existente por encima del saldo también falla
  begin update public.pagos set monto = 5000.01 where id = pid; assert false, 'update que excede debe fallar';
  exception when check_violation then null; end;

  -- incidencias
  insert into public.incidencias (unidad_id, descripcion) values ('c1000000-0000-4000-8000-000000000003', 'prueba') returning id into pid;
  assert (select resuelta_en from public.incidencias where id = pid) is null, 'abierta no tiene resuelta_en';
  update public.incidencias set estado = 'resuelta' where id = pid;
  assert (select resuelta_en from public.incidencias where id = pid) = public.hoy_mx(), 'resolver fija resuelta_en';
  update public.incidencias set estado = 'cerrada' where id = pid;
  assert (select resuelta_en from public.incidencias where id = pid) = public.hoy_mx(), 'cerrar la conserva';
  update public.incidencias set estado = 'abierta' where id = pid;
  assert (select resuelta_en from public.incidencias where id = pid) is null, 'reabrir la limpia';
end $$;

-- ============ Liquidaciones: vistas con RLS y marcar_liquidacion_pagada ============
-- Vistas: cada rol ve solo lo que sus políticas permiten
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(distinct propietario_id) from public.v_pagos_liquidables) = 1, 'María solo ve movimientos suyos en la vista';
  assert not exists (select 1 from public.v_pagos_liquidables where propiedad like '%Torre%'), 'María no ve Torre MTY';
  assert (select count(*) from public.v_gastos_liquidables) = 3, 'María ve sus 3 gastos en la vista';
  begin perform public.marcar_liquidacion_pagada(gen_random_uuid(), current_date);
        assert false, 'un propietario no puede cerrar liquidaciones';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform count(*) from public.v_pagos_liquidables; assert false, 'anon no lee la vista';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;

-- Cierre del borrador de Jorge (P2, hace 2 meses): desactualizado → falla; correcto → estampa y congela
do $$
declare lid uuid; m2 date := (date_trunc('month', current_date) - interval '2 months')::date; gid uuid; n int; fecha_pago_ok date;
begin
  select id into lid from public.liquidaciones where propietario_id = 'a1000000-0000-4000-8000-000000000002' and periodo = m2;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;

  -- un gasto nuevo en el periodo vuelve obsoleto el borrador
  gid := public.register_expense('c1000000-0000-4000-8000-000000000005', 'gasto tardío', 'otro', 100, m2 + 7, null, true);
  begin perform public.marcar_liquidacion_pagada(lid, current_date, null, 'SPEI-RLS-1');
        assert false, 'borrador desactualizado no debe cerrarse';
  exception when check_violation then
    assert sqlerrm like '%desactualizada%', 'mensaje de desactualizada: ' || sqlerrm; end;
  perform public.delete_expense(gid);

  -- fecha futura
  begin perform public.marcar_liquidacion_pagada(lid, current_date + 1);
        assert false, 'fecha futura no válida';
  exception when check_violation then null; end;

  -- cierre correcto
  begin perform public.marcar_liquidacion_pagada(lid, current_date);
        assert false, 'sin referencia no se cierra un depósito';
  exception when check_violation then assert sqlerrm like '%referencia%', sqlerrm; end;
  begin perform public.marcar_liquidacion_pagada(lid, current_date, 1, 'X');
        assert false, 'el monto debe coincidir con el neto';
  exception when check_violation then assert sqlerrm like '%no coincide%', sqlerrm; end;
  perform public.marcar_liquidacion_pagada(lid, current_date, null, 'SPEI-RLS-1');
  reset role;
  assert (select referencia_pago from public.liquidaciones where id = lid) = 'SPEI-RLS-1', 'referencia guardada';
  assert (select monto_transferido from public.liquidaciones where id = lid) = (select greatest(neto,0) from public.liquidaciones where id = lid), 'monto transferido = neto';

  select count(*) into n from public.pagos where liquidacion_id = lid;
  assert n = 2, format('2 pagos estampados (Torre MTY), hay %s', n);
  select count(*) into n from public.gastos where liquidacion_id = lid;
  assert n = 1, format('1 gasto cobrable estampado, hay %s', n);
  assert (select estado from public.liquidaciones where id = lid) = 'pagada', 'quedó pagada';
  assert (select fecha_pago from public.liquidaciones where id = lid) = current_date, 'fecha de pago';
  assert (select pagada_por from public.liquidaciones where id = lid) = 'f0000000-0000-4000-8000-000000000001', 'pagada_por = admin';

  -- ya pagada: no se vuelve a cerrar y quedó congelada
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  begin perform public.marcar_liquidacion_pagada(lid, current_date);
        assert false, 'ya pagada'; exception when check_violation then null; end;
  begin perform public.delete_payment((select id from public.pagos where liquidacion_id = lid limit 1));
        assert false, 'pago estampado congelado'; exception when check_violation then null; end;
  reset role;
end $$;

-- Orden de cierre: no se puede cerrar un periodo si hay uno anterior en borrador
do $$
declare m1 date := (date_trunc('month', current_date) - interval '1 month')::date;
        m2 date := (date_trunc('month', current_date) - interval '2 months')::date;
        l1 uuid; l0 uuid;
begin
  -- dos borradores de María (P1): hace 1 mes y este mes; el de hace 2 meses ya está pagado
  insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, neto)
  values ('a1000000-0000-4000-8000-000000000001', m1, 0, 5, 0, 0, 0) returning id into l1;
  insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos, neto)
  values ('a1000000-0000-4000-8000-000000000001', date_trunc('month', current_date)::date, 0, 5, 0, 0, 0) returning id into l0;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  begin perform public.marcar_liquidacion_pagada(l0, current_date);
        assert false, 'no se cierra el mes actual con un borrador anterior abierto';
  exception when check_violation then
    assert sqlerrm like 'Cierra primero%', 'mensaje de orden: ' || sqlerrm; end;
  reset role;
  delete from public.liquidaciones where id in (l0, l1);
end $$;

-- ============ service_role: privilegios explícitos (crons, crear accesos, /api/health) ============
do $$
declare n int;
begin
  set local role service_role;
  select count(*) into n from public.profiles;
  assert n >= 3, 'service_role lee profiles';
  begin insert into public.recordatorios_log (cargo_id, tipo) select id, 'atrasado' from public.cargos limit 1;
        assert false, 'service_role ya no escribe directo en recordatorios_log';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.configuracion) = 1, 'service_role lee configuración';
  perform public.actualizar_estados_cargos();                 -- el cron diario solo corre con service_role
  perform 1 from public.v_pagos_liquidables limit 1;
  reset role;
end $$;

-- ============ configuración: datos de pago y acceso ============
do $$
begin
  update public.configuracion set datos_pago = 'BBVA · CLABE 000000000000000000 · Anzu Rentas' where id = 1;
  begin update public.configuracion set datos_pago = repeat('x', 501) where id = 1;
        assert false, 'datos_pago > 500 caracteres debe fallar'; exception when check_violation then null; end;
  begin update public.configuracion set dias_gracia = 61 where id = 1;
        assert false, 'días de gracia > 60 deben fallar'; exception when check_violation then null; end;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.configuracion) = 0, 'un propietario no lee la configuración (datos de pago)';
  reset role;
end $$;
