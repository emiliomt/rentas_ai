-- Pruebas de la Fase 5: colocación de inquilinos (aplicantes, checklist, decisión humana, conversión a contrato).
-- Se ejecuta al final (después de rls/funciones/rieles/mensajes); arma su propio escenario: no depende del estado de la semilla.
-- Identidades: admin f…01 · María (propietaria) f…02.

do $$
declare
  v_prop uuid; v_u uuid; v_a uuid; v_b uuid; v_c uuid; ev jsonb; r jsonb; v_con uuid; v_inq uuid; v_n int;
begin
  -- Escenario: una propiedad existente de la semilla y una unidad nueva, vacía
  select id into v_prop from public.propiedades limit 1;
  insert into public.unidades (propiedad_id, identificador, estado) values (v_prop, 'COLOC-1', 'vacia') returning id into v_u;

  -- Reglas por defecto de la semilla/migración
  assert (select colocacion_ingreso_multiplo from public.configuracion) = 3, 'default: ingreso ≥ 3× renta';
  assert (select colocacion_min_referencias from public.configuracion) = 2, 'default: 2 referencias';
  assert (select colocacion_buro_sin_graves from public.configuracion), 'default: buró sin atrasos graves';

  -- Datos protegidos: la tabla no tiene esas columnas (no se evalúa ni se guarda edad, estado civil, hijos, nacionalidad)
  assert not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'applicants'
     and column_name ~* '(^|_)(edad|nacimiento|civil|hijos|nacionalidad|genero|sexo|religion|raza|etnia)($|_)'), 'applicants no guarda datos protegidos';
  assert not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'configuracion'
     and column_name ~* '(^|_)(edad|civil|hijos|nacionalidad)($|_)'), 'las reglas no usan datos protegidos';

  -- ===== Permisos: agent y service_role no operan colocación =====
  set local session authorization agent;
  begin perform public.create_applicant(v_u, 'X'); assert false, 'agent no crea aplicantes'; exception when insufficient_privilege then null; end;
  begin perform public.decide_applicant(gen_random_uuid(), 'aprobado'); assert false, 'agent no decide'; exception when insufficient_privilege then null; end;
  begin perform public.evaluate_applicant(gen_random_uuid()); assert false, 'agent no evalúa'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.applicants; assert false, 'agent no lee aplicantes'; exception when insufficient_privilege then null; end;
  reset session authorization;
  set local role service_role;
  begin perform public.create_applicant(v_u, 'X'); assert false, 'service_role no crea aplicantes'; exception when insufficient_privilege then null; end;
  begin perform public.decide_applicant(gen_random_uuid(), 'aprobado'); assert false, 'service_role no decide'; exception when insufficient_privilege then null; end;
  begin perform public.convert_applicant_to_contract(gen_random_uuid(), 1, 0, 1, current_date, current_date + 30); assert false, 'service_role no convierte'; exception when insufficient_privilege then null; end;
  begin insert into public.applicants (unidad_id, nombre) values (v_u, 'directo'); assert false, 'sin DML directo'; exception when insufficient_privilege then null; end;
  reset role;

  -- ===== María (propietaria): no ve aplicantes ni ejecuta funciones =====
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.applicants) = 0, 'propietario no ve aplicantes (RLS)';
  begin perform public.create_applicant(v_u, 'X'); assert false, 'propietario no crea'; exception when insufficient_privilege then null; end;
  begin perform public.decide_applicant(gen_random_uuid(), 'aprobado'); assert false, 'propietario no decide'; exception when insufficient_privilege then null; end;
  reset role;

  -- ===== Admin: flujo completo =====
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (select count(*) from public.applicants) >= 2, 'admin ve aplicantes';

  v_a := public.create_applicant(v_u, '  Aplicante A ', '81 1111 2222', 'A@Example.com', 10000);
  assert (select estado from public.unidades where id = v_u) = 'en_colocacion', 'el primer aplicante pone la unidad en colocación';
  assert (select etapa from public.applicants where id = v_a) = 'prospecto' and (select nombre from public.applicants where id = v_a) = 'Aplicante A', 'etapa inicial, nombre recortado';
  assert (select email from public.applicants where id = v_a) = 'a@example.com', 'correo en minúsculas';
  begin perform public.create_applicant(v_u, '   '); assert false, 'nombre vacío'; exception when others then assert sqlerrm like '%nombre%', sqlerrm; end;

  -- Checklist con datos faltantes: no cumple
  ev := public.evaluate_applicant(v_a);
  assert jsonb_array_length(ev -> 'reglas') = 4 and not (ev ->> 'cumple_todo')::boolean, 'sin datos → no cumple';
  assert (select count(*) from jsonb_array_elements(ev -> 'reglas') x where (x ->> 'clave') in ('ingreso','buro','referencias','antiguedad')) = 4, 'solo las 4 reglas';
  assert (select bool_and(not (x ->> 'cumple')::boolean) from jsonb_array_elements(ev -> 'reglas') x), 'todas fallan sin datos';

  -- Captura de datos; llaves no permitidas se rechazan
  begin perform public.update_applicant(v_a, '{"edad": 30}'); assert false, 'campo no permitido'; exception when others then assert sqlerrm like '%edad%', sqlerrm; end;
  begin perform public.update_applicant(v_a, '{"nacionalidad": "x"}'); assert false, 'campo no permitido'; exception when others then assert sqlerrm like '%nacionalidad%', sqlerrm; end;
  begin perform public.update_applicant(v_a, '{"buro_resultado": "malo"}'); assert false, 'buró inválido'; exception when others then assert sqlerrm like '%no es válido%', sqlerrm; end;
  begin perform public.update_applicant(v_a, '{"ingreso_verificado": true}'); assert false, 'verificado requiere ingreso'; exception when others then assert sqlerrm like '%no es válido%', sqlerrm; end;
  perform public.update_applicant(v_a, '{"ingreso_mensual_declarado": 29999.99, "empleador": "ACME", "antiguedad_meses": 5, "buro_resultado": "sin_atrasos",
     "referencias": [{"nombre":"R1","telefono":"8111"}, {"nombre":"R2","telefono":""}]}'::jsonb);
  ev := public.evaluate_applicant(v_a);
  r := (select x from jsonb_array_elements(ev -> 'reglas') x where x ->> 'clave' = 'ingreso');
  assert not (r ->> 'cumple')::boolean, 'ingreso 29,999.99 < 3 × 10,000';
  assert (select (x ->> 'cumple')::boolean from jsonb_array_elements(ev -> 'reglas') x where x ->> 'clave' = 'buro'), 'buró sin atrasos cumple';
  assert not (select (x ->> 'cumple')::boolean from jsonb_array_elements(ev -> 'reglas') x where x ->> 'clave' = 'referencias'), 'una referencia incompleta no cuenta';
  assert not (select (x ->> 'cumple')::boolean from jsonb_array_elements(ev -> 'reglas') x where x ->> 'clave' = 'antiguedad'), '5 < 6 meses';
  perform public.update_applicant(v_a, '{"ingreso_mensual_declarado": 30000, "ingreso_verificado": true, "antiguedad_meses": 6,
     "referencias": [{"nombre":"R1","telefono":"8111"}, {"nombre":"R2","telefono":"8222"}]}'::jsonb);
  ev := public.evaluate_applicant(v_a);
  assert (ev ->> 'cumple_todo')::boolean, 'justo en el límite cumple todo (≥)';

  -- Etapas
  begin perform public.set_applicant_stage(v_a, 'aprobado'); assert false, 'aprobar no es una etapa libre'; exception when others then assert sqlerrm like '%decisión%', sqlerrm; end;
  begin perform public.decide_applicant(v_a, 'aprobado'); assert false, 'solo desde evaluación'; exception when others then assert sqlerrm like '%evaluación%', sqlerrm; end;
  perform public.set_applicant_stage(v_a, 'documentos');
  perform public.set_applicant_stage(v_a, 'evaluacion');

  -- Documentos: la ruta debe ser del aplicante
  begin perform public.add_applicant_document(v_a, 'identificacion', 'aplicantes/' || gen_random_uuid() || '/x.pdf'); assert false, 'ruta ajena'; exception when others then assert sqlerrm like '%no corresponde%', sqlerrm; end;
  begin perform public.add_applicant_document(v_a, 'selfie', 'aplicantes/' || v_a || '/x.pdf'); assert false, 'tipo inválido'; exception when others then assert sqlerrm like '%Tipo de documento%', sqlerrm; end;
  perform public.add_applicant_document(v_a, 'identificacion', 'aplicantes/' || v_a || '/uno.pdf', 'INE.pdf');
  assert jsonb_array_length((select documentos from public.applicants where id = v_a)) = 1, 'documento registrado';
  assert public.remove_applicant_document(v_a, 'aplicantes/' || v_a || '/uno.pdf') = 'aplicantes/' || v_a || '/uno.pdf', 'devuelve el path a borrar';
  assert public.remove_applicant_document(v_a, 'aplicantes/' || v_a || '/uno.pdf') is null, 'ya no existe';

  -- Decisión: motivo obligatorio al rechazar; aprobación con todo cumplido no lo exige
  begin perform public.decide_applicant(v_a, 'rechazado'); assert false, 'rechazo sin motivo'; exception when others then assert sqlerrm like '%motivo%', sqlerrm; end;
  begin perform public.decide_applicant(v_a, 'quizas'); assert false, 'decisión inválida'; exception when others then assert sqlerrm like '%aprobado o rechazado%', sqlerrm; end;
  perform public.decide_applicant(v_a, 'aprobado');
  assert (select etapa from public.applicants where id = v_a) = 'aprobado', 'aprobado';
  assert (select decidido_por from public.applicants where id = v_a) = 'f0000000-0000-4000-8000-000000000001', 'decidido por la persona (auth.uid)';
  assert (select evaluacion_al_decidir ->> 'cumple_todo' from public.applicants where id = v_a) = 'true', 'checklist guardado al decidir';
  begin perform public.update_applicant(v_a, '{"empleador":"otro"}'); assert false, 'aprobado no se edita'; exception when others then assert sqlerrm like '%decisión%', sqlerrm; end;
  begin perform public.decide_applicant(v_a, 'rechazado', 'cambié de opinión'); assert false, 'no se decide dos veces'; exception when others then assert sqlerrm like '%evaluación%', sqlerrm; end;
  reset role;

  assert (select count(*) from public.action_log where action_type = 'applicant_approved' and (payload ->> 'applicant_id')::uuid = v_a
            and actor_type = 'human' and approved_by = 'f0000000-0000-4000-8000-000000000001' and jsonb_typeof(payload -> 'reglas') = 'array') = 1,
         'la aprobación queda en action_log con el checklist y quién aprobó';
  assert (select unit_id from public.action_log where action_type = 'applicant_approved' and (payload ->> 'applicant_id')::uuid = v_a) = v_u, 'ligada a la unidad';

  -- ===== Segundo aplicante: no cumple, se aprueba con justificación / se rechaza =====
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  v_b := public.create_applicant(v_u, 'Aplicante B', null, null, 10000);
  perform public.update_applicant(v_b, '{"ingreso_mensual_declarado": 12000, "buro_resultado": "atrasos_graves", "antiguedad_meses": 1}'::jsonb);
  perform public.set_applicant_stage(v_b, 'evaluacion');
  assert not (public.evaluate_applicant(v_b) ->> 'cumple_todo')::boolean, 'B no cumple';
  assert (select count(*) from jsonb_array_elements(public.evaluate_applicant(v_b) -> 'reglas') x where (x ->> 'cumple')::boolean) = 0, 'B incumple las 4';
  begin perform public.decide_applicant(v_b, 'aprobado'); assert false, 'aprobar incumpliendo exige justificación'; exception when others then assert sqlerrm like '%por qué se aprueba%', sqlerrm; end;
  perform public.decide_applicant(v_b, 'rechazado', 'No alcanza el ingreso');
  assert (select etapa from public.applicants where id = v_b) = 'rechazado', 'rechazado';
  reset role;
  assert (select count(*) from public.action_log where action_type = 'applicant_rejected' and (payload ->> 'applicant_id')::uuid = v_b and approved_by is not null) = 1, 'rechazo en action_log';

  -- Reglas configurables: se desactivan / se endurecen
  update public.configuracion set colocacion_ingreso_multiplo = 0, colocacion_min_referencias = 0, colocacion_antiguedad_min_meses = 0, colocacion_buro_sin_graves = false;
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (public.evaluate_applicant(v_b) ->> 'cumple_todo')::boolean, 'con las reglas apagadas cumple';
  reset role;
  update public.configuracion set colocacion_ingreso_multiplo = 5, colocacion_min_referencias = 3, colocacion_antiguedad_min_meses = 12, colocacion_buro_sin_graves = true;
  set local role authenticated;
  assert not (public.evaluate_applicant(v_a) ->> 'cumple_todo')::boolean, 'con reglas más duras A ya no cumple';
  reset role;
  update public.configuracion set colocacion_ingreso_multiplo = 3, colocacion_min_referencias = 2, colocacion_antiguedad_min_meses = 6, colocacion_buro_sin_graves = true;

  -- ===== Conversión a contrato =====
  set local role authenticated;
  begin perform public.convert_applicant_to_contract(v_b, 10000, 10000, 5, current_date, current_date + 365); assert false, 'rechazado no se convierte'; exception when others then assert sqlerrm like '%aprobado%', sqlerrm; end;
  begin perform public.convert_applicant_to_contract(v_a, 0, 10000, 5, current_date, current_date + 365); assert false, 'renta cero'; exception when others then assert sqlerrm like '%renta%', sqlerrm; end;
  begin perform public.convert_applicant_to_contract(v_a, 10000, 10000, 31, current_date, current_date + 365); assert false, 'día inválido'; exception when others then assert sqlerrm like '%día de pago%', sqlerrm; end;
  begin perform public.convert_applicant_to_contract(v_a, 10000, 10000, 5, current_date, current_date); assert false, 'fechas'; exception when others then assert sqlerrm like '%fecha de fin%', sqlerrm; end;
  r := public.convert_applicant_to_contract(v_a, 10000, 20000, 5, current_date, current_date + 365);
  reset role;
  v_inq := (r ->> 'inquilino_id')::uuid; v_con := (r ->> 'contrato_id')::uuid;
  assert (select etapa from public.applicants where id = v_a) = 'contrato', 'etapa contrato';
  assert (select inquilino_id from public.applicants where id = v_a) = v_inq and (select contrato_id from public.applicants where id = v_a) = v_con, 'ids ligados';
  assert (select nombre from public.inquilinos where id = v_inq) = 'Aplicante A'
     and (select ingreso_mensual_declarado from public.inquilinos where id = v_inq) = 30000
     and (select ingreso_verificado from public.inquilinos where id = v_inq)
     and (select jsonb_array_length(referencias) from public.inquilinos where id = v_inq) = 2, 'inquilino con los datos del aplicante';
  assert (select unidad_id from public.contratos where id = v_con) = v_u and (select estado from public.contratos where id = v_con) = 'borrador'
     and (select renta_mensual from public.contratos where id = v_con) = 10000 and (select deposito from public.contratos where id = v_con) = 20000, 'contrato en borrador con los términos';
  assert (select estado from public.unidades where id = v_u) = 'en_colocacion', 'con contrato en borrador la unidad sigue en colocación';
  assert (select count(*) from public.action_log where action_type = 'applicant_converted' and contract_id = v_con) = 1, 'conversión en action_log';

  -- Entrega: requiere contrato activo; al activarlo la unidad pasa a rentada
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  begin perform public.mark_applicant_delivered(v_a); assert false, 'sin contrato activo'; exception when others then assert sqlerrm like '%Activa el contrato%', sqlerrm; end;
  begin perform public.set_unit_placement(v_u, false); assert false, 'no se cierra con contrato en curso'; exception when others then assert sqlerrm like '%contrato en curso%', sqlerrm; end;
  reset role;
  update public.contratos set estado = 'activo' where id = v_con;
  assert (select estado from public.unidades where id = v_u) = 'rentada', 'contrato activo → rentada';
  set local role authenticated;
  perform public.mark_applicant_delivered(v_a);
  reset role;
  assert (select etapa from public.applicants where id = v_a) = 'entregado', 'entregado';
  assert (select count(*) from public.action_log where action_type = 'applicant_delivered' and contract_id = v_con) = 1, 'entrega registrada';

  -- Al terminar el contrato la unidad vuelve a vacía (no a colocación)
  update public.contratos set estado = 'terminado' where id = v_con;
  assert (select estado from public.unidades where id = v_u) = 'vacia', 'terminado → vacía';

  -- ===== set_unit_placement + el trigger respeta 'en_colocacion' =====
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  perform public.set_unit_placement(v_u, true);
  assert (select estado from public.unidades where id = v_u) = 'en_colocacion', 'iniciar colocación';
  reset role;
  update public.unidades set estado = 'mantenimiento' where id = v_u;
  set local role authenticated;
  begin perform public.set_unit_placement(v_u, true); assert false, 'mantenimiento no pasa a colocación'; exception when others then assert sqlerrm like '%vacía%', sqlerrm; end;
  begin perform public.create_applicant(v_u, 'Z'); assert false, 'no se registran aplicantes en mantenimiento'; exception when others then assert sqlerrm like '%vacías o en colocación%', sqlerrm; end;
  reset role;
  update public.unidades set estado = 'en_colocacion' where id = v_u;
  set local role authenticated;
  perform public.set_unit_placement(v_u, false);
  assert (select estado from public.unidades where id = v_u) = 'vacia', 'terminar colocación → vacía';
  reset role;

  -- Seed: Casa B (en colocación) trae aplicantes ficticios y el checklist distingue a uno del otro
  assert (select count(*) from public.applicants where unidad_id = 'c1000000-0000-4000-8000-000000000008') >= 2, 'semilla: aplicantes en Casa B';
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  assert (public.evaluate_applicant('f1000000-0000-4000-8000-000000000001') ->> 'cumple_todo')::boolean, 'semilla: Aplicante Uno cumple';
  assert not (public.evaluate_applicant('f1000000-0000-4000-8000-000000000002') ->> 'cumple_todo')::boolean, 'semilla: Aplicante Dos no cumple';
  reset role;
end $$;
