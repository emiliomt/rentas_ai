-- Pruebas de la Fase 1: registro de acciones, rol `agent`, funciones de operación y campos nuevos.
-- Se ejecuta DESPUÉS de migraciones + seed + rls.sql. Cada bloque falla con ASSERT/excepción.
-- Identidades: admin f…01 · María (propietaria) f…02.   Para actuar como agente se usa SET SESSION AUTHORIZATION
-- (cambia session_user, que es lo que mira contexto_actor), no solo SET ROLE.

-- ============ Semilla (criterios de aceptación de datos) ============
do $$
begin
  assert (select count(*) from public.propietarios) = 3, 'semilla: 3 propietarios';
  assert (select count(*) from public.unidades) = 8, 'semilla: 8 unidades';
  assert (select count(*) from public.propiedades) = 4, 'semilla: 4 propiedades';
  assert (select count(*) from public.unidades where estado = 'vacia') >= 1, 'semilla: hay una unidad libre (Casa B) para colocación';
  assert (select count(*) from public.action_log) >= 5, 'semilla: action_log trae filas de ejemplo';
  assert (select count(*) from public.inquilinos where ingreso_mensual_declarado is not null) >= 3, 'semilla: inquilinos con datos de evaluación';
end $$;

-- ============ action_log: solo escritura, nadie la toca directo ============
do $$
begin
  begin update public.action_log set minutes = 99; assert false, 'update debe fallar'; exception when raise_exception then null; end;
  begin delete from public.action_log;               assert false, 'delete debe fallar'; exception when raise_exception then null; end;
  begin truncate public.action_log;                  assert false, 'truncate debe fallar'; exception when raise_exception then null; end;
end $$;

do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.action_log) >= 5, 'admin lee la bitácora';
  begin insert into public.action_log (actor_type, actor_id, action_type) values ('human', 'x', 'y');
        assert false, 'admin no inserta directo'; exception when insufficient_privilege then null; end;
  begin perform public.log_action('x', 'human', 'x'); assert false, 'log_action no es ejecutable por clientes'; exception when insufficient_privilege then null; end;
  begin perform public.contexto_actor(); assert false, 'contexto_actor es interna'; exception when insufficient_privilege then null; end;
  reset role;

  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.action_log) = 0, 'el propietario no ve la bitácora';
  assert (select count(*) from public.action_minutes) = 0, 'el propietario no ve los minutos';
  reset role;

  set local role anon;
  begin perform count(*) from public.action_log; assert false, 'anon no lee la bitácora'; exception when insufficient_privilege then null; end;
  reset role;

  set local role service_role;
  begin insert into public.action_log (actor_type, actor_id, action_type) values ('agent', 'x', 'y');
        assert false, 'service_role no inserta directo'; exception when insufficient_privilege then null; end;
  begin perform public.log_action('x', 'agent', 'x'); assert false, 'service_role no ejecuta log_action'; exception when insufficient_privilege then null; end;
  reset role;
end $$;

-- ============ Escritura directa denegada en las tablas de dinero/estado ============
do $$
declare t text; v_rol text;
begin
  foreach v_rol in array array['authenticated', 'service_role', 'anon'] loop
    foreach t in array array['pagos', 'cargos', 'gastos', 'incidencias', 'liquidaciones', 'recordatorios_log'] loop
      assert not has_table_privilege(v_rol, 'public.' || t, 'insert'), format('%s no debe poder INSERT en %s', v_rol, t);
      assert not has_table_privilege(v_rol, 'public.' || t, 'update'), format('%s no debe poder UPDATE en %s', v_rol, t);
      assert not has_table_privilege(v_rol, 'public.' || t, 'delete'), format('%s no debe poder DELETE en %s', v_rol, t);
    end loop;
  end loop;
  assert has_table_privilege('authenticated', 'public.pagos', 'select'), 'authenticated sí lee pagos (RLS decide)';
end $$;

-- ============ Rol agent: sin tablas, sin secretos, solo funciones permitidas ============
do $$
declare r record; f record; permitidas text[] := array['create_incident','generate_settlement','list_overdue_charges','queue_message','normalizar_telefono_wa'];
begin
  select rolsuper, rolbypassrls, rolcanlogin, rolcreatedb, rolcreaterole, rolconnlimit, rolinherit into r from pg_roles where rolname = 'agent';
  assert found, 'existe el rol agent';
  assert not r.rolsuper and not r.rolbypassrls and not r.rolcreatedb and not r.rolcreaterole and not r.rolinherit, 'agent sin privilegios de sistema';
  assert r.rolcanlogin and r.rolconnlimit = 5, 'agent puede iniciar sesión, máx. 5 conexiones';
  assert (select rolpassword is null from pg_authid where rolname = 'agent'), 'agent NO tiene contraseña en el repositorio (se define por fuera)';
  assert not has_schema_privilege('agent', 'public', 'create'), 'agent no crea objetos';

  for r in select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname in ('public', 'auth', 'storage') and c.relkind in ('r', 'v', 'm', 'p', 'f') loop
    assert not has_table_privilege('agent', r.oid, 'select,insert,update,delete,truncate,references,trigger'),
      format('agent no debe tener privilegios sobre %s', r.relname);
  end loop;

  -- Barrido de funciones: agent SOLO ejecuta la lista cerrada; anon no ejecuta ninguna de operación
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' loop
    assert has_function_privilege('agent', f.oid, 'execute') = (f.proname = any (permitidas)),
      format('agent y la función %s: permiso inesperado', f.proname);
    assert not has_function_privilege('anon', f.oid, 'execute'), format('anon no debe ejecutar %s', f.proname);
  end loop;
  -- funciones internas: nadie que no sea el dueño
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname in ('log_action', 'contexto_actor', 'actor_uuid') or p.proname like 'trg\_%') loop
    assert not has_function_privilege('authenticated', f.oid, 'execute') and not has_function_privilege('service_role', f.oid, 'execute'),
      format('%s es interna', f.proname);
  end loop;
end $$;

-- Agente: no lee tablas, no suplanta a un admin con claims, solo incidencias
do $$
declare v_u uuid := 'c1000000-0000-4000-8000-000000000005'; v_id uuid; n_antes int; l record;
begin
  select count(*) into n_antes from public.action_log where action_type = 'incident_created';
  set local session authorization agent;
  begin perform count(*) from public.pagos;        assert false, 'agent no lee pagos'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.propietarios; assert false, 'agent no lee propietarios'; exception when insufficient_privilege then null; end;
  begin perform count(*) from auth.users;          assert false, 'agent no lee auth.users'; exception when insufficient_privilege then null; end;
  begin perform public.register_payment(gen_random_uuid(), 1, current_date, 'spei'); assert false, 'agent no registra pagos'; exception when insufficient_privilege then null; end;
  begin perform public.generate_charges(date_trunc('month', current_date)::date);    assert false, 'agent no genera cargos (aún)'; exception when insufficient_privilege then null; end;
  begin perform public.actualizar_estados_cargos();                                  assert false, 'agent no actualiza estados'; exception when insufficient_privilege then null; end;
  begin perform public.log_action('x', 'agent', 'x');                                assert false, 'agent no escribe en la bitácora directo'; exception when insufficient_privilege then null; end;

  -- Intento de hacerse pasar por admin fijando los claims de JWT (cualquier sesión puede hacer set_config)
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  v_id := public.create_incident(v_u, 'Fuga reportada por agente', 'alta', '{}', 'cobranza-whatsapp', 1.5);
  reset session authorization;

  select * into l from public.action_log where action_type = 'incident_created' and (payload->>'incidencia_id')::uuid = v_id;
  assert l.actor_type = 'agent', 'con claims de admin, sigue siendo agente: ' || l.actor_type;
  assert l.actor_id = 'agent:cobranza-whatsapp', 'etiqueta del agente: ' || l.actor_id;
  assert l.minutes = 1.5 and l.unit_id = v_u, 'minutos y unidad registrados';
  assert (select count(*) from public.action_log where action_type = 'incident_created') = n_antes + 1, 'una sola fila';
  delete from public.incidencias where id = v_id;
end $$;

-- Defensa en profundidad: aunque a agent le concedieran EXECUTE por error, la función lo rechaza
do $$
begin
  grant execute on function public.register_payment(uuid, numeric, date, public.metodo_pago, text, text, numeric) to agent;
  set local session authorization agent;
  begin perform public.register_payment(gen_random_uuid(), 1, current_date, 'spei');
        assert false, 'debe rechazar a agent';
  exception when insufficient_privilege then
    assert sqlerrm like '%no está permitida para agentes%', 'mensaje: ' || sqlerrm; end;
  reset session authorization;
  revoke execute on function public.register_payment(uuid, numeric, date, public.metodo_pago, text, text, numeric) from agent;
end $$;

-- Quién es quién
do $$
declare v_cargo uuid; v_pago uuid; v_pago2 uuid; l record; n int;
begin
  select id into v_cargo from public.cargos where contrato_id = 'e1000000-0000-4000-8000-000000000006'
     and periodo = date_trunc('month', current_date)::date;

  -- propietario autenticado: sin permiso
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  begin perform public.register_payment(v_cargo, 100, current_date, 'spei'); assert false, 'un propietario no registra pagos';
  exception when insufficient_privilege then null; end;
  begin perform public.create_incident('c1000000-0000-4000-8000-000000000001', 'x'); assert false, 'un propietario no crea incidencias';
  exception when insufficient_privilege then null; end;
  reset role;
  -- anon: ni siquiera ejecuta
  set local role anon;
  begin perform public.register_payment(v_cargo, 100, current_date, 'spei'); assert false, 'anon no ejecuta';
  exception when insufficient_privilege then null; end;
  reset role;

  -- admin (persona): actor human con su uuid; minutos por defecto de action_minutes
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  v_pago := public.register_payment(v_cargo, 3000, current_date, 'spei', 'c1/pagos/x.png');
  v_pago2 := public.register_payment(v_cargo, 100, current_date, 'otro', null, null, 7.25);   -- 'otro' (migración 11) y minutos propios
  reset role;

  select * into l from public.action_log where action_type = 'payment_registered' and (payload->>'pago_id')::uuid = v_pago;
  assert l.actor_type = 'human' and l.actor_id = 'f0000000-0000-4000-8000-000000000001', 'persona: actor_id = auth.uid()';
  assert l.minutes = 3.00, 'minutos por defecto de action_minutes: ' || l.minutes;
  assert l.unit_id = 'c1000000-0000-4000-8000-000000000007' and l.contract_id = 'e1000000-0000-4000-8000-000000000006', 'unidad y contrato del cargo';
  assert (l.payload->>'monto')::numeric = 3000 and l.payload->>'metodo' = 'spei' and (l.payload->>'con_comprobante')::boolean, 'payload';
  select * into l from public.action_log where action_type = 'payment_registered' and (payload->>'pago_id')::uuid = v_pago2;
  assert l.minutes = 7.25 and l.payload->>'metodo' = 'otro', 'minutos propios y método otro';
  assert (select registrado_por from public.pagos where id = v_pago) = 'f0000000-0000-4000-8000-000000000001', 'registrado_por = admin';
  assert (select estado from public.cargos where id = v_cargo) in ('parcial', 'vencido'), 'el cargo quedó con pago parcial';

  -- service_role (sistema/cron): actor agent 'system:…'
  set local role service_role;
  perform public.generate_charges(date_trunc('month', current_date)::date, 'prueba-sql');
  reset role;
  -- (los cargos del mes ya existían: no hay fila de charges_generated; el actor se verifica en el bloque de generación)
end $$;

-- ============ Pagos: validaciones, eliminación y congelamiento ============
do $$
declare v_cargo uuid; v_pago uuid; v_antes int; v_liq_pago uuid;
begin
  select id into v_cargo from public.cargos where contrato_id = 'e1000000-0000-4000-8000-000000000006'
     and periodo = date_trunc('month', current_date)::date;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;

  begin perform public.register_payment(v_cargo, 100000, current_date, 'spei'); assert false, 'excede el saldo';
  exception when check_violation then assert sqlerrm like '%excede el saldo%', sqlerrm; end;
  begin perform public.register_payment(v_cargo, 0, current_date, 'spei'); assert false, 'monto 0';
  exception when others then assert sqlerrm like '%mayor a 0%', sqlerrm; end;
  begin perform public.register_payment(v_cargo, 10, current_date + 1, 'spei'); assert false, 'fecha futura';
  exception when others then assert sqlerrm like '%no puede ser futura%', sqlerrm; end;
  begin perform public.register_payment(gen_random_uuid(), 10, current_date, 'spei'); assert false, 'cargo inexistente';
  exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;

  reset role;
  select count(*) into v_antes from public.action_log where action_type = 'payment_deleted';
  select id into v_pago from public.pagos where cargo_id = v_cargo and metodo = 'otro';
  set local role authenticated;
  perform public.delete_payment(v_pago);
  reset role;
  assert (select count(*) from public.action_log where action_type = 'payment_deleted') = v_antes + 1, 'eliminar pago se registra';
  assert not exists (select 1 from public.pagos where id = v_pago), 'el pago ya no existe';

  -- un pago de una liquidación pagada no se elimina
  select id into v_liq_pago from public.pagos where liquidacion_id is not null limit 1;
  set local role authenticated;
  begin perform public.delete_payment(v_liq_pago); assert false, 'pago liquidado';
  exception when check_violation then assert sqlerrm like '%liquidación pagada%', sqlerrm; end;
  begin perform public.delete_payment(gen_random_uuid()); assert false, 'pago inexistente';
  exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  reset role;
end $$;

-- ============ Generación de cargos (reglas de vigencia) ============
do $$
declare
  v_prop uuid; v_u uuid[] := '{}'; v_c uuid[] := '{}'; v_id uuid; i int; r jsonb; v_per date := date '2024-06-01';
  v_antes int; v_creados_log int;
  casos jsonb := '[
    {"estado":"activo",   "ini":"2024-06-05", "fin":"2024-12-31"},
    {"estado":"activo",   "ini":"2024-06-06", "fin":"2024-12-31"},
    {"estado":"activo",   "ini":"2024-01-01", "fin":"2024-06-05"},
    {"estado":"activo",   "ini":"2024-01-01", "fin":"2024-06-04"},
    {"estado":"borrador", "ini":"2024-01-01", "fin":"2024-12-31"},
    {"estado":"terminado","ini":"2024-01-01", "fin":"2024-12-31"}
  ]'::jsonb;
begin
  -- escenario: 6 contratos de prueba, cada uno en su unidad (día de pago 5 → vence 2024-06-05)
  insert into public.propiedades (nombre, direccion, ciudad, propietario_id)
  values ('PRUEBA cargos', 'x', 'x', 'a1000000-0000-4000-8000-000000000001') returning id into v_prop;
  for i in 0..5 loop
    insert into public.unidades (propiedad_id, identificador, estado) values (v_prop, 'T' || i, 'vacia') returning id into v_id;
    v_u := v_u || v_id;
    insert into public.contratos (unidad_id, inquilino_id, renta_mensual, deposito, dia_pago, fecha_inicio, fecha_fin, estado)
    values (v_id, 'd1000000-0000-4000-8000-000000000001', 1000 + i, 0, 5,
            (casos->i->>'ini')::date, (casos->i->>'fin')::date, (casos->i->>'estado')::public.estado_contrato) returning id into v_id;
    v_c := v_c || v_id;
  end loop;

  select count(*) into v_antes from public.action_log;
  -- persona admin genera
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  r := public.generate_charges(v_per, null, 6);
  reset role;
  -- se crean: caso 0 (vence = inicio) y caso 2 (vence = fin). Omitidos: caso 1, 3 y los 6 contratos de la semilla (inician después).
  assert (r->>'creados')::int = 2, 'creados: ' || r::text;
  assert (r->>'ya_existian')::int = 0, 'ya existían: ' || r::text;
  assert (r->>'omitidos')::int = 2 + 6, 'omitidos (2 de prueba + 6 de la semilla por vigencia): ' || r::text;
  assert exists (select 1 from public.cargos where contrato_id = v_c[1] and periodo = v_per and monto = 1000 and vence = '2024-06-05'), 'caso 0 con monto y vence';
  assert exists (select 1 from public.cargos where contrato_id = v_c[3] and periodo = v_per), 'caso 2 (vence = fin) sí';
  assert not exists (select 1 from public.cargos where contrato_id in (v_c[2], v_c[4], v_c[5], v_c[6]) and periodo = v_per), 'borrador, terminado, vence antes del inicio o después del fin: no';
  -- bitácora: una fila por cargo + una agregada con minutos propios
  select count(*) into v_creados_log from public.action_log where action_type = 'charge_created' and contract_id = any (v_c);
  assert v_creados_log = 2, 'una fila charge_created por cargo: ' || v_creados_log;
  assert (select count(*) from public.action_log) = v_antes + 3, 'total +3 filas';
  assert (select minutes from public.action_log where action_type = 'charges_generated' and actor_type = 'human'
             and payload->>'periodo' = '2024-06-01') = 6, 'minutos propios en la agregada, actor persona';

  -- idempotente: otra ejecución no crea ni registra nada
  select count(*) into v_antes from public.action_log;
  set local role service_role;
  r := public.generate_charges(v_per, 'cron-mensual');
  reset role;
  assert (r->>'creados')::int = 0 and (r->>'ya_existian')::int = 2, 'idempotente: ' || r::text;
  assert (select count(*) from public.action_log) = v_antes, 'sin cambios no hay filas';

  -- sistema (service_role): actor agent «system:…» cuando sí crea
  delete from public.cargos where contrato_id = any (v_c);
  set local role service_role;
  perform public.generate_charges(v_per, 'cron-mensual');
  reset role;
  assert (select count(*) from public.action_log where action_type = 'charges_generated' and actor_id = 'system:cron-mensual'
             and actor_type = 'agent' and payload->>'periodo' = '2024-06-01') = 1, 'actor del sistema: agent «system:cron-mensual»';

  -- validaciones
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  begin perform public.generate_charges(date '2024-06-15'); assert false, 'día ≠ 1'; exception when others then assert sqlerrm like '%primer día%', sqlerrm; end;
  begin perform public.generate_charges((date_trunc('month', current_date) + interval '1 month')::date); assert false, 'futuro';
  exception when others then assert sqlerrm like '%futuros%', sqlerrm; end;
  reset role;

  -- ajustar y eliminar un cargo (con la sesión del admin)
  select id into v_id from public.cargos where contrato_id = v_c[1] and periodo = v_per;
  set local role authenticated;
  perform public.update_charge(v_id, 900, '2024-06-08');
  begin perform public.update_charge(v_id, 0, '2024-06-08'); assert false, 'monto 0'; exception when others then assert sqlerrm like '%mayor a 0%', sqlerrm; end;
  reset role;
  assert (select monto from public.cargos where id = v_id) = 900 and (select vence from public.cargos where id = v_id) = '2024-06-08', 'cargo ajustado';
  assert (select (payload->>'monto_antes')::numeric from public.action_log where action_type = 'charge_updated' and (payload->>'cargo_id')::uuid = v_id) = 1000, 'bitácora con valores antes/después';
  -- con un pago, no baja del pagado ni se elimina
  insert into public.pagos (cargo_id, monto, fecha, metodo) values (v_id, 500, '2024-06-06', 'efectivo');
  set local role authenticated;
  begin perform public.update_charge(v_id, 499.99, '2024-06-08'); assert false, 'bajo lo pagado'; exception when others then assert sqlerrm like '%no puede ser menor a $500.00%', sqlerrm; end;
  begin perform public.delete_charge(v_id); assert false, 'con pagos'; exception when others then assert sqlerrm like '%ya tiene pagos%', sqlerrm; end;
  perform public.delete_charge((select id from public.cargos where contrato_id = v_c[3] and periodo = v_per));
  reset role;
  assert exists (select 1 from public.action_log where action_type = 'charge_deleted'), 'eliminar cargo se registra';

  -- limpieza de la escenografía
  delete from public.pagos where cargo_id = v_id;
  delete from public.cargos where contrato_id = any (v_c);
  delete from public.contratos where id = any (v_c);
  delete from public.unidades where id = any (v_u);
  delete from public.propiedades where id = v_prop;
end $$;

-- ============ Gastos ============
do $$
declare v_g uuid; v_liq uuid; l record;
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  v_g := public.register_expense('c1000000-0000-4000-8000-000000000001', '  Reparación de boiler ', 'mantenimiento', 1850.5, current_date, ' Plomería  ', true, 'u/gastos/a.png');
  reset role;
  select * into l from public.action_log where action_type = 'expense_registered' and (payload->>'gasto_id')::uuid = v_g;
  assert l.actor_type = 'human' and l.unit_id = 'c1000000-0000-4000-8000-000000000001' and l.minutes = 4, 'alta de gasto registrada';
  assert (select concepto from public.gastos where id = v_g) = 'Reparación de boiler', 'concepto sin espacios';
  assert (select proveedor from public.gastos where id = v_g) = 'Plomería', 'proveedor sin espacios';
  assert (select registrado_por from public.gastos where id = v_g) = 'f0000000-0000-4000-8000-000000000001', 'registrado_por';

  set local role authenticated;
  perform public.update_expense(v_g, 'Boiler nuevo', 'mantenimiento', 2000, current_date, null, false);   -- comprobante null: se conserva
  begin perform public.register_expense('c1000000-0000-4000-8000-000000000001', '', 'otro', 10, current_date); assert false, 'concepto vacío';
  exception when others then assert sqlerrm like '%Describe el gasto%', sqlerrm; end;
  begin perform public.register_expense('c1000000-0000-4000-8000-000000000001', 'x', 'otro', -1, current_date); assert false, 'monto negativo';
  exception when others then assert sqlerrm like '%mayor a 0%', sqlerrm; end;
  begin perform public.register_expense('c1000000-0000-4000-8000-000000000001', 'x', 'otro', 1, current_date + 1); assert false, 'futuro';
  exception when others then assert sqlerrm like '%futura%', sqlerrm; end;
  begin perform public.register_expense(gen_random_uuid(), 'x', 'otro', 1, current_date); assert false, 'unidad inexistente';
  exception when others then assert sqlerrm like '%unidad no existe%', sqlerrm; end;
  reset role;
  assert (select monto from public.gastos where id = v_g) = 2000 and not (select cobrar_a_propietario from public.gastos where id = v_g), 'gasto actualizado';
  assert (select comprobante_path from public.gastos where id = v_g) = 'u/gastos/a.png', 'comprobante conservado';
  assert (select (payload->>'monto_antes')::numeric from public.action_log where action_type = 'expense_updated' and (payload->>'gasto_id')::uuid = v_g) = 1850.5, 'actualización registrada';

  set local role authenticated;
  perform public.delete_expense(v_g);
  -- un gasto liquidado ni se edita ni se borra
  reset role;
  select id into v_liq from public.gastos where liquidacion_id is not null limit 1;
  set local role authenticated;
  begin perform public.update_expense(v_liq, 'x', 'otro', 1, current_date); assert false, 'gasto liquidado';
  exception when check_violation then assert sqlerrm like '%liquidación pagada%', sqlerrm; end;
  begin perform public.delete_expense(v_liq); assert false, 'gasto liquidado (borrado)';
  exception when check_violation then null; end;
  reset role;
  assert exists (select 1 from public.action_log where action_type = 'expense_deleted' and (payload->>'gasto_id')::uuid = v_g), 'baja registrada';
end $$;

-- ============ Incidencias ============
do $$
declare v_i uuid; v_u uuid := 'c1000000-0000-4000-8000-000000000005'; l record;
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  v_i := public.create_incident(v_u, ' Gotera en baño ', 'urgente', array['a.png', 'b.png']);
  begin perform public.create_incident(v_u, '   '); assert false, 'descripción vacía'; exception when others then assert sqlerrm like '%Describe la incidencia%', sqlerrm; end;
  begin perform public.create_incident(v_u, repeat('x', 2001)); assert false, 'muy larga'; exception when others then assert sqlerrm like '%demasiado larga%', sqlerrm; end;
  begin perform public.create_incident(v_u, 'x', 'media', array(select 'f' || g from generate_series(1, 11) g)); assert false, '11 fotos';
  exception when others then assert sqlerrm like '%Máximo 10 fotos%', sqlerrm; end;
  begin perform public.create_incident(gen_random_uuid(), 'x'); assert false, 'unidad inexistente'; exception when others then assert sqlerrm like '%unidad no existe%', sqlerrm; end;
  reset role;
  select * into l from public.action_log where action_type = 'incident_created' and (payload->>'incidencia_id')::uuid = v_i;
  assert l.actor_type = 'human' and l.unit_id = v_u and l.minutes = 5 and (l.payload->>'fotos')::int = 2, 'alta de incidencia por persona';
  assert (select descripcion from public.incidencias where id = v_i) = 'Gotera en baño', 'descripción recortada';

  set local role authenticated;
  perform public.update_incident(v_i, 'Gotera en baño', 'alta', 'resuelta');                       -- fotos null: se conservan
  reset role;
  assert (select resuelta_en from public.incidencias where id = v_i) = public.hoy_mx(), 'resuelta_en por trigger';
  assert cardinality((select fotos from public.incidencias where id = v_i)) = 2, 'fotos conservadas';
  assert (select payload->>'estado_antes' from public.action_log where action_type = 'incident_updated' and (payload->>'incidencia_id')::uuid = v_i) = 'abierta', 'estado antes';
  assert (select payload->>'estado_despues' from public.action_log where action_type = 'incident_updated' and (payload->>'incidencia_id')::uuid = v_i) = 'resuelta', 'estado después';
  set local role authenticated;
  perform public.update_incident(v_i, 'Gotera en baño', 'alta', 'abierta', array['a.png']);       -- quitar una foto
  perform public.delete_incident(v_i);
  begin perform public.delete_incident(v_i); assert false, 'ya no existe'; exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  reset role;
  assert exists (select 1 from public.action_log where action_type = 'incident_deleted' and (payload->>'incidencia_id')::uuid = v_i), 'baja registrada';
end $$;

-- ============ Liquidaciones: borrador, eliminación y cierre registrados ============
do $$
declare v_l uuid; v_p3 constant uuid := 'a1000000-0000-4000-8000-000000000003';
        m1 date := (date_trunc('month', current_date) - interval '1 month')::date;
        v_u uuid; v_g1 uuid; v_g2 uuid; v_g3 uuid; r jsonb; v_gtos numeric; v_tok text; v_tok2 text;
begin
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  -- el borrador de seed de hace 2 meses bloquearía el orden de cierre: se descarta para este escenario
  perform public.delete_settlement_draft(id) from public.liquidaciones where propietario_id = v_p3 and estado = 'borrador';
  v_u := (select u.id from public.unidades u join public.propiedades pr on pr.id = u.propiedad_id where pr.propietario_id = v_p3 limit 1);
  v_g1 := public.register_expense(v_u, 'gasto base', 'otro', 100, m1 + 3, null, true);
  r := public.generate_settlement(v_p3, m1);
  v_l := (r->>'id')::uuid;
  assert (r->>'creada')::boolean, 'primera generación crea';
  assert (r->>'gastos')::numeric >= 100, 'incluye el gasto cobrable';
  assert (r->>'neto')::numeric = (r->>'rentas_cobradas')::numeric - (r->>'comision')::numeric - (r->>'gastos')::numeric + (r->>'saldo_anterior')::numeric, 'identidad del neto';
  assert (r->>'comision')::numeric = round((r->>'rentas_cobradas')::numeric * (r->>'comision_pct')::numeric / 100, 2), 'comisión = % de lo cobrado';
  -- idempotente: mismo periodo → mismo borrador, recalculado
  r := public.generate_settlement(v_p3, m1);
  assert (r->>'id')::uuid = v_l and not (r->>'creada')::boolean, 'segunda generación actualiza, no duplica';
  v_gtos := (r->>'gastos')::numeric;
  -- gasto > umbral: queda pendiente y fuera de la liquidación
  v_g2 := public.register_expense(v_u, 'gasto grande', 'mantenimiento', 5000, m1 + 4, null, true);
  assert (select aprobacion from public.gastos where id = v_g2) = 'pendiente_aprobacion_propietario', 'gasto > 2,000 queda pendiente';
  assert (select aprobacion from public.gastos where id = v_g1) = 'no_requerida', 'gasto chico no requiere aprobación';
  r := public.generate_settlement(v_p3, m1);
  assert (r->>'gastos')::numeric = v_gtos and (r->>'gastos_pendientes')::int = 1 and (r->>'gastos_pendientes_monto')::numeric = 5000, 'el pendiente no se cobra al propietario';
  -- no se cobra gasto no aprobado: ni siquiera marcándolo no cobrable→cobrable sin pasar por la regla
  -- enlace de un solo uso
  v_tok := public.request_expense_approval(v_g2);
  assert length(v_tok) = 64, 'token de 64 hex';
  assert not exists (select 1 from public.aprobaciones_gasto where token_hash = v_tok), 'el token no se guarda en claro';
  v_tok2 := public.request_expense_approval(v_g2);
  assert (select count(*) from public.aprobaciones_gasto where gasto_id = v_g2 and decision = 'reemplazado') = 1, 'el enlace anterior queda reemplazado';
  begin perform public.generate_settlement(v_p3, date '2026-01-15'); assert false, 'periodo ≠ día 1';
  exception when others then assert sqlerrm like '%primer día%', sqlerrm; end;
  begin perform public.generate_settlement(v_p3, (date_trunc('month', current_date) + interval '1 month')::date); assert false, 'futuro';
  exception when others then assert sqlerrm like '%futuros%', sqlerrm; end;
  begin perform public.generate_settlement(gen_random_uuid(), m1); assert false, 'propietario inexistente';
  exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  begin perform public.generate_settlement('a1000000-0000-4000-8000-000000000001', (date_trunc('month', current_date) - interval '2 months')::date);
        assert false, 'sobre una liquidación pagada';
  exception when others then assert sqlerrm like '%ya está pagada%', sqlerrm; end;
  reset role;
  -- el enlace solo lo consume service_role
  set local role authenticated;
  begin perform public.decide_expense_approval(v_tok2, 'aprobar'); assert false, 'admin no usa el enlace'; exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform public.get_expense_approval(v_tok2); assert false, 'anon no consulta'; exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  assert public.get_expense_approval(v_tok2)->>'estado' = 'valida', 'vigente';
  assert public.get_expense_approval(v_tok)->>'estado' = 'usada', 'reemplazado = no sirve';
  assert public.get_expense_approval('zzz')->>'estado' = 'invalida', 'basura = inválido';
  begin perform public.decide_expense_approval(v_tok, 'aprobar'); assert false, 'reemplazado'; exception when others then assert sqlerrm like '%ya se usó%', sqlerrm; end;
  begin perform public.decide_expense_approval(v_tok2, 'tal'); assert false, 'decisión inválida'; exception when others then assert sqlerrm like '%no válida%', sqlerrm; end;
  assert public.decide_expense_approval(v_tok2, 'aprobar', 'ok') = 'aprobado', 'aprobado';
  begin perform public.decide_expense_approval(v_tok2, 'rechazar'); assert false, 'un solo uso'; exception when others then assert sqlerrm like '%ya se usó%', sqlerrm; end;
  reset role;
  assert (select aprobacion from public.gastos where id = v_g2) = 'aprobado' and (select aprobacion_por from public.gastos where id = v_g2) like 'owner:%', 'aprobado por el propietario';
  assert exists (select 1 from public.action_log where action_type = 'expense_approved' and actor_type = 'human' and actor_id like 'owner:%'
                    and approved_by like 'owner:%' and (payload->>'gasto_id')::uuid = v_g2), 'decisión en action_log';
  assert not exists (select 1 from public.action_log where payload::text like '%' || v_tok2 || '%'), 'el token nunca se escribe en la bitácora';
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  r := public.generate_settlement(v_p3, m1);
  assert (r->>'gastos')::numeric = v_gtos + 5000 and (r->>'gastos_pendientes')::int = 0, 'aprobado entra a la liquidación';
  -- cambiar el monto de un aprobado invalida la aprobación
  perform public.update_expense(v_g2, 'gasto grande', 'mantenimiento', 6000, m1 + 4, null, true);
  assert (select aprobacion from public.gastos where id = v_g2) = 'pendiente_aprobacion_propietario', 'monto distinto → vuelve a pendiente';
  -- rechazado: no se cobra
  v_tok := public.request_expense_approval(v_g2);
  reset role;
  set local role service_role;
  assert public.decide_expense_approval(v_tok, 'rechazar', 'no lo autorizo') = 'rechazado', 'rechazado';
  reset role;
  assert (select not cobrar_a_propietario from public.gastos where id = v_g2), 'rechazado no se cobra';
  assert exists (select 1 from public.action_log where action_type = 'expense_rejected' and (payload->>'gasto_id')::uuid = v_g2), 'rechazo en action_log';
  -- enlace vencido
  set local role authenticated;
  v_g3 := public.register_expense(v_u, 'otro grande', 'otro', 3000, m1 + 5, null, true);
  v_tok := public.request_expense_approval(v_g3, 1);
  reset role;
  update public.aprobaciones_gasto set expira_en = now() - interval '1 minute' where gasto_id = v_g3;
  set local role service_role;
  assert public.get_expense_approval(v_tok)->>'estado' = 'expirada', 'vencido';
  begin perform public.decide_expense_approval(v_tok, 'aprobar'); assert false, 'vencido'; exception when others then assert sqlerrm like '%venció%', sqlerrm; end;
  reset role;
  -- agent (n8n) puede generar, no decidir
  set local session authorization agent;
  assert (public.generate_settlement(v_p3, m1, 'n8n-liquidacion', 3)->>'id')::uuid = v_l, 'agent genera liquidaciones';
  begin perform public.decide_expense_approval(v_tok, 'aprobar'); assert false, 'agent no decide'; exception when insufficient_privilege then null; end;
  begin perform public.request_expense_approval(v_g3); assert false, 'agent no pide enlaces'; exception when insufficient_privilege then null; end;
  reset session authorization;
  assert exists (select 1 from public.action_log where action_type = 'settlement_generated' and actor_type = 'agent' and actor_id = 'agent:n8n-liquidacion' and minutes = 3), 'agent registrado';
  assert (select count(*) from public.liquidaciones where propietario_id = v_p3 and periodo = m1) = 1, 'un solo borrador';
  delete from public.gastos where id in (v_g1, v_g2, v_g3);
  update public.liquidaciones set neto = neto where id = v_l;
  set local role authenticated;
  perform public.delete_settlement_draft(v_l);
  begin perform public.delete_settlement_draft((select id from public.liquidaciones where estado = 'pagada' limit 1)); assert false, 'pagada';
  exception when check_violation then null; end;
  begin perform public.delete_settlement_draft(gen_random_uuid()); assert false, 'inexistente'; exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  reset role;
  assert exists (select 1 from public.action_log where action_type = 'settlement_draft_deleted' and (payload->>'liquidacion_id')::uuid = v_l), 'borrado registrado';

  -- el cierre de la liquidación de Jorge (rls.sql) quedó en la bitácora, con el neto
  assert exists (select 1 from public.action_log where action_type = 'settlement_paid' and actor_type = 'human'
                    and actor_id = 'f0000000-0000-4000-8000-000000000001' and (payload->>'neto')::numeric = 21662.50), 'cierre registrado con actor y neto';
end $$;

-- ============ Recordatorios: contador idempotente ============
do $$
declare v_c uuid := (select id from public.cargos order by created_at limit 1); n int;
begin
  update public.cargos set recordatorios_enviados = 0 where id = v_c;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert public.register_reminder_sent(v_c, 'atrasado') = 1, 'primera marca';
  assert public.register_reminder_sent(v_c, 'atrasado') = 1, 'repetir el mismo tipo el mismo día no suma';
  assert public.register_reminder_sent(v_c, 'vence_hoy') = 2, 'otro tipo suma';
  assert public.undo_reminder_sent(v_c, 'atrasado') = 1, 'deshacer resta';
  assert public.undo_reminder_sent(v_c, 'atrasado') = 1, 'deshacer dos veces no resta de más';
  assert public.undo_reminder_sent(v_c, 'vence_hoy') = 0, 'vuelve a 0';
  assert public.undo_reminder_sent(v_c, 'vence_hoy') = 0, 'nunca negativo';
  begin perform public.register_reminder_sent(gen_random_uuid(), 'atrasado'); assert false, 'cargo inexistente'; exception when others then assert sqlerrm like '%no existe%', sqlerrm; end;
  reset role;
  assert (select count(*) from public.action_log where action_type = 'reminder_marked_sent' and (payload->>'cargo_id')::uuid = v_c) = 2, 'marcas registradas';
  assert (select count(*) from public.action_log where action_type = 'reminder_unmarked' and (payload->>'cargo_id')::uuid = v_c) = 2, 'deshechos registrados';
  begin update public.cargos set recordatorios_enviados = -1 where id = v_c; assert false, 'contador negativo'; exception when check_violation then null; end;
end $$;

-- ============ Cron diario: registra cuántos estados cambió ============
do $$
declare v_c uuid; n int; v_antes int;
begin
  select id into v_c from public.cargos where estado = 'vencido' limit 1;
  update public.cargos set estado = 'pendiente' where id = v_c;    -- simula un cargo que dejó de estar al día
  select count(*) into v_antes from public.action_log where action_type = 'charge_states_updated';
  set local role service_role;
  n := public.actualizar_estados_cargos();
  reset role;
  assert n >= 1 and (select estado from public.cargos where id = v_c) = 'vencido', 'el cron lo marca vencido';
  assert (select count(*) from public.action_log where action_type = 'charge_states_updated') = v_antes + 1, 'se registra el cambio';
  assert (select actor_id from public.action_log where action_type = 'charge_states_updated' order by created_at desc limit 1) = 'system:cron', 'actor system:cron';
  set local role service_role;
  n := public.actualizar_estados_cargos();
  reset role;
  assert n = 0 and (select count(*) from public.action_log where action_type = 'charge_states_updated') = v_antes + 1, 'sin cambios no registra';
end $$;

-- ============ Campos nuevos ============
do $$
begin
  assert (select array_agg(e.enumlabel::text order by e.enumsortorder) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'metodo_pago')
         @> array['spei', 'efectivo', 'deposito', 'otro'], 'metodo_pago: spei, efectivo, deposito, otro';
  assert not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'metodo_pago' and e.enumlabel = 'transferencia'), 'ya no existe «transferencia»';
  assert not exists (select 1 from public.pagos where metodo::text = 'transferencia'), 'sin pagos con el valor viejo';

  begin update public.inquilinos set ingreso_mensual_declarado = -1 where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'ingreso negativo'; exception when check_violation then null; end;
  begin update public.inquilinos set ingreso_verificado = true where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'verificado sin ingreso declarado'; exception when check_violation then null; end;
  begin update public.inquilinos set buro_resultado = 'excelente' where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'buró inválido'; exception when check_violation then null; end;
  begin update public.inquilinos set antiguedad_meses = 1201 where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'antigüedad absurda'; exception when check_violation then null; end;
  begin update public.inquilinos set referencias = '{"a":1}'::jsonb where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'referencias debe ser arreglo'; exception when check_violation then null; end;
  begin update public.inquilinos set referencias = (select jsonb_agg(jsonb_build_object('nombre', g)) from generate_series(1, 11) g) where id = 'd1000000-0000-4000-8000-000000000003';
        assert false, 'más de 10 referencias'; exception when check_violation then null; end;
  update public.inquilinos set referencias = '[{"nombre":"A","telefono":"8100000000","relacion":"Familiar"}]'::jsonb, buro_resultado = 'sin_atrasos'
   where id = 'd1000000-0000-4000-8000-000000000003';

  -- el propietario no ve nada de esto (no hay política sobre inquilinos)
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.inquilinos) = 0, 'el propietario no lee datos de evaluación';
  reset role;
end $$;
