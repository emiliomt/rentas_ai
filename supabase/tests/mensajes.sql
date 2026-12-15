-- Pruebas de la Fase 4: cola de mensajes (borrador → aprobado → enviado), rol agent y list_overdue_charges.
-- Se ejecuta después de migraciones + seed + rls.sql + funciones.sql + rieles.sql. Identidades: admin f…01 · María f…02.
-- Contrato e…05 = Depto 102 (moroso).

do $$
declare v_id uuid; v_id2 uuid; v_n int; m jsonb; r record;
begin
  assert public.normalizar_telefono_wa('81 1234 5678') = '528112345678', '10 dígitos';
  assert public.normalizar_telefono_wa('+52 81 1234 5678') = '528112345678', 'con +52';
  assert public.normalizar_telefono_wa('+52 1 81 1234 5678') = '528112345678', 'formato antiguo 521';
  assert public.normalizar_telefono_wa('123') is null and public.normalizar_telefono_wa(null) is null, 'inválidos';

  -- ===== agent: crea borradores, lee cargos vencidos, no aprueba =====
  set local session authorization agent;
  v_id := public.queue_message('81 1234 5678', 'recordatorio_atrasado', 'Hola, tu renta está atrasada.', '{"dias":3}'::jsonb,
                               'e1000000-0000-4000-8000-000000000005', null, 'prueba:1', 'Inquilino Prueba', 'cobranza-whatsapp', 1);
  assert v_id is not null, 'agent crea un borrador';
  assert public.queue_message('8112345678', 'recordatorio_atrasado', 'otro texto', '{}', null, null, 'prueba:1') = v_id, 'mismo dedupe_key: devuelve el existente';
  begin perform public.queue_message('abc', 'recordatorio_atrasado', 'x'); assert false, 'teléfono inválido';
  exception when others then assert sqlerrm like '%teléfono%', sqlerrm; end;
  begin perform public.queue_message('8112345678', 'Plantilla Mala', 'x'); assert false, 'plantilla inválida';
  exception when others then assert sqlerrm like '%Plantilla%', sqlerrm; end;
  begin perform public.queue_message('8112345678', 'libre', ''); assert false, 'cuerpo vacío';
  exception when others then assert sqlerrm like '%entre 1 y 4000%', sqlerrm; end;
  begin perform public.queue_message('8112345678', 'libre', 'x', '[]'::jsonb); assert false, 'variables no objeto';
  exception when others then assert sqlerrm like '%objeto JSON%', sqlerrm; end;
  begin perform public.queue_message('8112345678', 'libre', 'x', '{}', null, gen_random_uuid()); assert false, 'cargo inexistente';
  exception when others then assert sqlerrm like '%cargo no existe%', sqlerrm; end;
  select count(*) into v_n from public.list_overdue_charges();
  assert v_n >= 1, 'list_overdue_charges devuelve cargos vencidos con saldo';
  assert not exists (select 1 from public.list_overdue_charges() where saldo <= 0 or dias_atraso < 1), 'solo con saldo y ya vencidos';
  begin perform public.approve_messages(array[v_id]); assert false, 'agent no aprueba'; exception when insufficient_privilege then null; end;
  begin perform public.discard_message(v_id); assert false, 'agent no descarta'; exception when insufficient_privilege then null; end;
  begin perform public.begin_message_send(v_id); assert false, 'agent no envía'; exception when insufficient_privilege then null; end;
  begin perform public.mark_message_sent(v_id, 'dry-run'); assert false, 'agent no marca enviado'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.outbound_messages; assert false, 'agent no lee la tabla'; exception when insufficient_privilege then null; end;
  -- con claims de admin sigue siendo agente
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  begin perform public.approve_messages(array[v_id]); assert false, 'claims falsos no aprueban'; exception when insufficient_privilege then null; end;
  reset session authorization;

  assert (select estado from public.outbound_messages where id = v_id) = 'borrador', 'queda en borrador';
  assert (select destinatario from public.outbound_messages where id = v_id) = '528112345678', 'teléfono normalizado';
  assert (select creado_por from public.outbound_messages where id = v_id) = 'agent' and (select creado_por_id from public.outbound_messages where id = v_id) = 'agent:cobranza-whatsapp', 'creado por el agente';
  assert (select contract_id from public.outbound_messages where id = v_id) = 'e1000000-0000-4000-8000-000000000005', 'ligado al contrato';
  assert (select count(*) from public.action_log where action_type = 'message_queued' and (payload->>'message_id')::uuid = v_id) = 1, 'encolado una sola vez en action_log';

  -- ===== RLS: el propietario no ve nada; sin DML directo =====
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.outbound_messages) = 0, 'el propietario no ve la cola';
  begin perform public.approve_messages(array[v_id]); assert false, 'propietario no aprueba'; exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform count(*) from public.outbound_messages; assert false, 'anon no lee'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.outbound_messages) >= 1, 'admin ve la cola';
  begin insert into public.outbound_messages (destinatario, plantilla, cuerpo, creado_por, creado_por_id) values ('528112345678', 'libre', 'x', 'human', 'x');
        assert false, 'sin insert directo'; exception when insufficient_privilege then null; end;
  begin update public.outbound_messages set estado = 'enviado'; assert false, 'sin update directo'; exception when insufficient_privilege then null; end;
  -- sin aprobar no se puede enviar (aunque se intente por la función de envío)
  reset role;
  set local role service_role;
  assert public.begin_message_send(v_id) is null, 'un borrador no se envía';
  reset role;

  -- ===== persona: aprueba (lote), descarta, envío manual =====
  set local role authenticated;
  v_id2 := public.queue_message('8112345679', 'libre', 'Mensaje de la persona', '{}', null, null, 'prueba:2');
  assert (select creado_por from public.outbound_messages where id = v_id2) = 'human', 'creado por una persona';
  assert public.approve_messages(array[v_id, v_id2, gen_random_uuid()]) = 2, 'aprueba en lote (ignora ids ajenos)';
  assert public.approve_messages(array[v_id]) = 0, 'aprobar de nuevo no hace nada';
  begin perform public.approve_messages(array[]::uuid[]); assert false, 'lote vacío'; exception when others then assert sqlerrm like '%entre 1 y 200%', sqlerrm; end;
  reset role;
  assert (select aprobado_por from public.outbound_messages where id = v_id) = 'f0000000-0000-4000-8000-000000000001' and (select aprobado_at from public.outbound_messages where id = v_id) is not null, 'aprobado por el admin';
  assert exists (select 1 from public.action_log where action_type = 'message_approved' and actor_type = 'human' and approved_by = 'f0000000-0000-4000-8000-000000000001' and (payload->>'message_id')::uuid = v_id), 'aprobación en action_log';

  -- ===== envío por la app (service_role): reservar → marcar enviado; sin doble envío =====
  set local role service_role;
  m := public.begin_message_send(v_id);
  assert m is not null and m->>'cuerpo' = 'Hola, tu renta está atrasada.' and m->>'destinatario' = '528112345678', 'reserva y devuelve el mensaje';
  assert public.begin_message_send(v_id) is null, 'segundo envío concurrente: no se reserva';
  perform public.mark_message_sent(v_id, 'dry-run', 'dry:1');
  begin perform public.mark_message_sent(v_id, 'dry-run'); assert false, 'ya enviado'; exception when others then assert sqlerrm like '%no está pendiente%', sqlerrm; end;
  assert public.begin_message_send(v_id) is null, 'un enviado no se reenvía';
  -- fallo y reintento
  m := public.begin_message_send(v_id2);
  perform public.mark_message_failed(v_id2, 'WhatsApp no respondió');
  reset role;
  assert (select estado from public.outbound_messages where id = v_id) = 'enviado' and (select enviado_at from public.outbound_messages where id = v_id) is not null and (select proveedor from public.outbound_messages where id = v_id) = 'dry-run', 'enviado con proveedor';
  assert (select estado from public.outbound_messages where id = v_id2) = 'fallido' and (select error from public.outbound_messages where id = v_id2) = 'WhatsApp no respondió', 'fallido con el error';
  assert exists (select 1 from public.action_log where action_type = 'message_sent' and (payload->>'message_id')::uuid = v_id and actor_id = 'system:mensajeria'), 'envío en action_log (sistema)';
  set local role authenticated;
  perform public.retry_message(v_id2);
  begin perform public.retry_message(v_id); assert false, 'solo fallidos'; exception when others then assert sqlerrm like '%fallidos%', sqlerrm; end;
  reset role;
  assert (select estado from public.outbound_messages where id = v_id2) = 'aprobado', 'reintento vuelve a aprobado';
  set local role service_role;
  assert public.begin_message_send(v_id2) is not null, 'se puede reenviar';
  reset role;
  update public.outbound_messages set envio_iniciado_at = now() - interval '11 minutes' where id = v_id2;
  set local role service_role;
  assert public.begin_message_send(v_id2) is not null, 'una reserva vieja (caída) se puede retomar';
  reset role;

  -- descartar y envío manual
  set local role authenticated;
  v_id := public.queue_message('8112345680', 'libre', 'Para descartar');
  perform public.discard_message(v_id, 'ya pagó');
  begin perform public.discard_message(v_id); assert false, 'ya descartado'; exception when others then assert sqlerrm like '%ya no se puede%', sqlerrm; end;
  begin perform public.approve_messages(array[v_id]); assert v_n is not null; end;
  v_id := public.queue_message('8112345681', 'libre', 'Lo mandé yo');
  perform public.mark_message_sent_manually(v_id);
  reset role;
  assert (select estado from public.outbound_messages where id = v_id) = 'enviado' and (select proveedor from public.outbound_messages where id = v_id) = 'manual', 'envío manual';
  assert (select estado from public.outbound_messages where motivo_descarte = 'ya pagó') = 'descartado', 'descartado con motivo';

  -- service_role no aprueba ni descarta
  set local role service_role;
  begin perform public.approve_messages(array[v_id]); assert false, 'service_role no aprueba'; exception when insufficient_privilege then null; end;
  reset role;
end $$;
