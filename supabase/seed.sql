-- =============================================================================
-- Anzu Rentas · SEED DE DEMOSTRACIÓN — TODOS LOS DATOS SON FICTICIOS
-- Nombres con prefijo "[FICTICIO]", correos @demo.anzu.test, RFC genérico y CLABE con banco inexistente (000).
-- SOLO PARA DESARROLLO LOCAL. NO ejecutar en producción (crea usuarios con contraseña conocida).
-- 3 propietarios, 4 propiedades, 8 unidades (Casa B de Saltillo queda libre: pasará a «en colocación» en la Fase 5).
-- Fechas relativas a hoy: siempre hay historial de 3 meses, un moroso y un contrato por vencer.
-- =============================================================================

create temp table _m as
select date_trunc('month', current_date)::date                       as m0,
       (date_trunc('month', current_date) - interval '1 month')::date as m1,
       (date_trunc('month', current_date) - interval '2 months')::date as m2;

-- ---------- Usuarios de Auth (contraseña local: demo-anzu-2026) ----------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, email_change, email_change_token_new, recovery_token)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('demo-anzu-2026', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
  from (values
    ('f0000000-0000-4000-8000-000000000001'::uuid, 'admin@demo.anzu.test'),
    ('f0000000-0000-4000-8000-000000000002'::uuid, 'maria.garza@demo.anzu.test'),
    ('f0000000-0000-4000-8000-000000000003'::uuid, 'jorge.salinas@demo.anzu.test'),
    ('f0000000-0000-4000-8000-000000000004'::uuid, 'laura.cantu@demo.anzu.test')
  ) as u(id, email);

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
  from auth.users u
 where u.email like '%@demo.anzu.test';

-- ---------- Propietarios ----------
insert into public.propietarios (id, nombre, email, telefono, rfc, clabe, comision_pct) values
  ('a1000000-0000-4000-8000-000000000001', '[FICTICIO] María Elena Garza Treviño', 'maria.garza@demo.anzu.test',
   '8100000001', 'XAXX010101000', '000000000000000013', 5.00),
  ('a1000000-0000-4000-8000-000000000002', '[FICTICIO] Jorge Alberto Salinas Cantú', 'jorge.salinas@demo.anzu.test',
   '8100000002', null, '000000000000000026', 4.50),
  ('a1000000-0000-4000-8000-000000000003', '[FICTICIO] Laura Cantú Villarreal', 'laura.cantu@demo.anzu.test',
   '8100000003', null, '000000000000000039', 5.00);

insert into public.profiles (id, rol, propietario_id, nombre) values
  ('f0000000-0000-4000-8000-000000000001', 'admin',       null,                                   '[FICTICIO] Operador Anzu'),
  ('f0000000-0000-4000-8000-000000000002', 'propietario', 'a1000000-0000-4000-8000-000000000001', '[FICTICIO] María Elena Garza Treviño'),
  ('f0000000-0000-4000-8000-000000000003', 'propietario', 'a1000000-0000-4000-8000-000000000002', '[FICTICIO] Jorge Alberto Salinas Cantú'),
  ('f0000000-0000-4000-8000-000000000004', 'propietario', 'a1000000-0000-4000-8000-000000000003', '[FICTICIO] Laura Cantú Villarreal');

-- ---------- Propiedades (4) ----------
insert into public.propiedades (id, nombre, direccion, ciudad, propietario_id) values
  ('b1000000-0000-4000-8000-000000000001', '[FICTICIO] Colotlán',     '[FICTICIO] Calle Ejemplo 100, Col. Demo', 'Colotlán, Jalisco',        'a1000000-0000-4000-8000-000000000001'),
  ('b1000000-0000-4000-8000-000000000002', '[FICTICIO] Torre MTY',    '[FICTICIO] Av. Ficticia 2000, Col. Demo', 'Monterrey, Nuevo León',    'a1000000-0000-4000-8000-000000000002'),
  ('b1000000-0000-4000-8000-000000000003', '[FICTICIO] Casa Cumbres', '[FICTICIO] Cerrada Demo 45, Cumbres',     'Monterrey, Nuevo León',    'a1000000-0000-4000-8000-000000000001'),
  ('b1000000-0000-4000-8000-000000000004', '[FICTICIO] Casa Saltillo', '[FICTICIO] Calle Ejemplo 300, Col. Demo',  'Saltillo, Coahuila',        'a1000000-0000-4000-8000-000000000003');

-- ---------- Unidades (8) ----------
insert into public.unidades (id, propiedad_id, identificador, estado) values
  ('c1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'Casa 1',       'rentada'),
  ('c1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000001', 'Casa 2',       'rentada'),
  ('c1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000001', 'Casa 3',       'mantenimiento'),
  ('c1000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000003', 'Casa única',   'rentada'),
  ('c1000000-0000-4000-8000-000000000005', 'b1000000-0000-4000-8000-000000000002', 'Depto 101',    'rentada'),
  ('c1000000-0000-4000-8000-000000000006', 'b1000000-0000-4000-8000-000000000002', 'Depto 102',    'rentada'),
  ('c1000000-0000-4000-8000-000000000007', 'b1000000-0000-4000-8000-000000000004', 'Casa A',       'rentada'),
  ('c1000000-0000-4000-8000-000000000008', 'b1000000-0000-4000-8000-000000000004', 'Casa B',       'vacia');

-- ---------- Inquilinos ----------
insert into public.inquilinos (id, nombre, telefono, email, aval_texto) values
  ('d1000000-0000-4000-8000-000000000001', '[FICTICIO] Ana Lucía Ramos',     '8100001001', 'ana.ramos@demo.anzu.test',     '[FICTICIO] Aval: Pedro Ramos (hermano), inmueble demo'),
  ('d1000000-0000-4000-8000-000000000002', '[FICTICIO] Carlos Mendoza',      '8100001002', 'carlos.mendoza@demo.anzu.test','[FICTICIO] Póliza jurídica demo #0001'),
  ('d1000000-0000-4000-8000-000000000003', '[FICTICIO] Familia Treviño Lara','8100001003', null,                           '[FICTICIO] Aval: Luis Lara, inmueble demo'),
  ('d1000000-0000-4000-8000-000000000004', '[FICTICIO] Daniela Ortega',      '8100001004', 'daniela.ortega@demo.anzu.test','[FICTICIO] Póliza jurídica demo #0002'),
  ('d1000000-0000-4000-8000-000000000005', '[FICTICIO] Roberto Cavazos',     '8100001005', 'roberto.cavazos@demo.anzu.test','[FICTICIO] Aval: Marta Cavazos, inmueble demo'),
  ('d1000000-0000-4000-8000-000000000006', '[FICTICIO] Sofía Hinojosa',      '8100001006', 'sofia.hinojosa@demo.anzu.test','[FICTICIO] Póliza jurídica demo #0003');

-- Datos para evaluar inquilinos (todos ficticios)
update public.inquilinos set ingreso_mensual_declarado = 28000, ingreso_verificado = true, empleador = '[FICTICIO] Manufacturas Demo SA',
       antiguedad_meses = 48, buro_resultado = 'sin_atrasos',
       referencias = '[{"nombre":"[FICTICIO] Pedro Ramos","telefono":"8100009001","relacion":"Familiar"},{"nombre":"[FICTICIO] Lucía Pérez","telefono":"8100009002","relacion":"Laboral"}]'::jsonb
 where id = 'd1000000-0000-4000-8000-000000000001';
update public.inquilinos set ingreso_mensual_declarado = 19000, empleador = '[FICTICIO] Comercializadora Demo', antiguedad_meses = 14, buro_resultado = 'atrasos_leves'
 where id = 'd1000000-0000-4000-8000-000000000002';
update public.inquilinos set ingreso_mensual_declarado = 65000, ingreso_verificado = true, empleador = '[FICTICIO] Despacho Demo', antiguedad_meses = 96, buro_resultado = 'sin_historial'
 where id = 'd1000000-0000-4000-8000-000000000006';

-- ---------- Contratos activos (6). Inician hace 5 meses; el de Casa 2 vence en ~35 días. ----------
insert into public.contratos (id, unidad_id, inquilino_id, renta_mensual, deposito, dia_pago,
                              fecha_inicio, fecha_fin, estado, tiene_garantia, garantia_pct, garantia_tope_meses)
select v.id, v.unidad_id, v.inquilino_id, v.renta, v.renta, v.dia,
       (date_trunc('month', current_date) - interval '5 months')::date,
       coalesce(v.fin, (date_trunc('month', current_date) - interval '5 months' + interval '1 year' - interval '1 day')::date),
       'activo', v.garantia, v.g_pct, v.g_meses
  from (values
    ('e1000000-0000-4000-8000-000000000001'::uuid,'c1000000-0000-4000-8000-000000000001'::uuid,'d1000000-0000-4000-8000-000000000001'::uuid,  8500.00::numeric,  5, null::date,                  false, null::numeric, null::int),
    ('e1000000-0000-4000-8000-000000000002'::uuid,'c1000000-0000-4000-8000-000000000002'::uuid,'d1000000-0000-4000-8000-000000000002'::uuid,  7500.00::numeric, 10, (current_date + 35),         false, null, null),
    ('e1000000-0000-4000-8000-000000000003'::uuid,'c1000000-0000-4000-8000-000000000004'::uuid,'d1000000-0000-4000-8000-000000000003'::uuid, 14500.00::numeric,  1, null,                      false, null, null),
    ('e1000000-0000-4000-8000-000000000004'::uuid,'c1000000-0000-4000-8000-000000000005'::uuid,'d1000000-0000-4000-8000-000000000004'::uuid, 12000.00::numeric,  1, null,                      false, null, null),
    ('e1000000-0000-4000-8000-000000000005'::uuid,'c1000000-0000-4000-8000-000000000006'::uuid,'d1000000-0000-4000-8000-000000000005'::uuid, 11500.00::numeric, 15, null,                      false, null, null),
    ('e1000000-0000-4000-8000-000000000006'::uuid,'c1000000-0000-4000-8000-000000000007'::uuid,'d1000000-0000-4000-8000-000000000006'::uuid, 13000.00::numeric,  5, null,                      true,  100.00, 3)
  ) as v(id, unidad_id, inquilino_id, renta, dia, fin, garantia, g_pct, g_meses);

-- ---------- Cargos: 3 meses por contrato (el estado lo calcula el trigger) ----------
insert into public.cargos (contrato_id, periodo, monto, vence)
select c.id, p::date, c.renta_mensual, p::date + (c.dia_pago - 1)
  from public.contratos c
 cross join generate_series((select m2 from _m)::timestamp, (select m0 from _m)::timestamp, interval '1 month') p
 where c.estado = 'activo';

-- ---------- Pagos ----------
-- Hace 2 meses: todos pagaron completo.
insert into public.pagos (cargo_id, monto, fecha, metodo, registrado_por)
select ca.id, ca.monto, ca.vence,
       case when co.dia_pago % 2 = 0 then 'efectivo' else 'spei' end::public.metodo_pago,
       'f0000000-0000-4000-8000-000000000001'
  from public.cargos ca join public.contratos co on co.id = ca.contrato_id
 where ca.periodo = (select m2 from _m);

-- Mes pasado: todos completo excepto Depto 102 (moroso, sin pago) y Depto 201 (pago parcial, también vencido).
insert into public.pagos (cargo_id, monto, fecha, metodo, registrado_por)
select ca.id, ca.monto, ca.vence, 'spei', 'f0000000-0000-4000-8000-000000000001'
  from public.cargos ca
 where ca.periodo = (select m1 from _m)
   and ca.contrato_id not in ('e1000000-0000-4000-8000-000000000005', 'e1000000-0000-4000-8000-000000000006');

insert into public.pagos (cargo_id, monto, fecha, metodo, registrado_por)
select ca.id, ca.monto * 0.5, ca.vence + 2, 'deposito', 'f0000000-0000-4000-8000-000000000001'
  from public.cargos ca
 where ca.periodo = (select m1 from _m)
   and ca.contrato_id = 'e1000000-0000-4000-8000-000000000006';

-- Este mes: Casa 1, Casa única y Depto 101 pagaron; Casa 2 pagó parcial; el resto pendiente.
insert into public.pagos (cargo_id, monto, fecha, metodo, registrado_por)
select ca.id, ca.monto, least(ca.vence, current_date), 'spei', 'f0000000-0000-4000-8000-000000000001'
  from public.cargos ca
 where ca.periodo = (select m0 from _m)
   and ca.contrato_id in ('e1000000-0000-4000-8000-000000000001',
                          'e1000000-0000-4000-8000-000000000003',
                          'e1000000-0000-4000-8000-000000000004');

insert into public.pagos (cargo_id, monto, fecha, metodo, registrado_por)
select ca.id, 3000.00, current_date, 'efectivo', 'f0000000-0000-4000-8000-000000000001'
  from public.cargos ca
 where ca.periodo = (select m0 from _m)
   and ca.contrato_id = 'e1000000-0000-4000-8000-000000000002';

-- ---------- Gastos (7) ----------
insert into public.gastos (unidad_id, concepto, categoria, monto, fecha, proveedor, cobrar_a_propietario, registrado_por) values
  ('c1000000-0000-4000-8000-000000000001', '[FICTICIO] Reparación de boiler',                'mantenimiento', 1850.00, (select m2 from _m) + 11, '[FICTICIO] Plomería Ejemplo',   true,  'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000004', '[FICTICIO] Predial',                              'predial',       4200.00, (select m2 from _m) + 19, 'Tesorería (demo)',              true,  'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000005', '[FICTICIO] Luz de áreas comunes',                 'luz',            780.00, (select m2 from _m) + 14, 'CFE (demo)',                    true,  'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000005', '[FICTICIO] Pintura de depto',                     'mantenimiento', 3400.00, (select m1 from _m) + 7,  '[FICTICIO] Pinturas Demo',      true,  'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000006', '[FICTICIO] Recibo de agua',                       'agua',           320.50, (select m1 from _m) + 9,  'SADM (demo)',                   true,  'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000002', '[FICTICIO] Visita de inspección (cortesía Anzu)', 'otro',           400.00, (select m1 from _m) + 14, null,                            false, 'f0000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-000000000007', '[FICTICIO] Carta de cobranza',                    'legal',         1500.00, current_date,             '[FICTICIO] Despacho Demo',      true,  'f0000000-0000-4000-8000-000000000001');

-- ---------- Incidencias (3) ----------
insert into public.incidencias (unidad_id, descripcion, prioridad, estado, fecha, resuelta_en) values
  ('c1000000-0000-4000-8000-000000000005', '[FICTICIO] Gotera en baño principal',                'alta',  'abierta',    current_date - 3,  null),
  ('c1000000-0000-4000-8000-000000000008', '[FICTICIO] Pintura pendiente antes de colocar',      'media', 'en_proceso', current_date - 10, null),
  ('c1000000-0000-4000-8000-000000000001', '[FICTICIO] Foco fundido en pasillo',                 'baja',  'resuelta',   current_date - 20, current_date - 18);

-- ---------- Liquidaciones de hace 2 meses ----------
-- María (P1): pagada y congelada. Jorge (P2) y Laura (P3): borrador (el propietario no la ve en el portal).
do $$
declare
  r record; v_m2 date; v_fin date; v_cobrado numeric; v_gastos numeric; v_comision numeric;
  v_id uuid; v_pagada boolean;
begin
  select m2 into v_m2 from _m;
  v_fin := (v_m2 + interval '1 month')::date;
  for r in select id, comision_pct from public.propietarios order by id loop
    select coalesce(sum(p.monto), 0) into v_cobrado
      from public.pagos p
      join public.cargos ca on ca.id = p.cargo_id
      join public.contratos co on co.id = ca.contrato_id
      join public.unidades u on u.id = co.unidad_id
      join public.propiedades pr on pr.id = u.propiedad_id
     where pr.propietario_id = r.id and p.fecha >= v_m2 and p.fecha < v_fin;

    select coalesce(sum(g.monto), 0) into v_gastos
      from public.gastos g
      join public.unidades u on u.id = g.unidad_id
      join public.propiedades pr on pr.id = u.propiedad_id
     where pr.propietario_id = r.id and g.cobrar_a_propietario and g.fecha >= v_m2 and g.fecha < v_fin;

    v_comision := round(v_cobrado * r.comision_pct / 100, 2);
    v_pagada := (r.id = 'a1000000-0000-4000-8000-000000000001');

    insert into public.liquidaciones (propietario_id, periodo, rentas_cobradas, comision_pct, comision, gastos,
                                      saldo_anterior, neto, estado, fecha_pago, pagada_por)
    values (r.id, v_m2, v_cobrado, r.comision_pct, v_comision, v_gastos, 0,
            v_cobrado - v_comision - v_gastos,
            case when v_pagada then 'pagada' else 'borrador' end::public.estado_liquidacion,
            case when v_pagada then v_m2 + 35 end,
            case when v_pagada then 'f0000000-0000-4000-8000-000000000001'::uuid end)
    returning id into v_id;

    if v_pagada then
      update public.pagos set liquidacion_id = v_id
       where fecha >= v_m2 and fecha < v_fin
         and cargo_id in (select ca.id from public.cargos ca
                            join public.contratos co on co.id = ca.contrato_id
                            join public.unidades u on u.id = co.unidad_id
                            join public.propiedades pr on pr.id = u.propiedad_id
                           where pr.propietario_id = r.id);
      update public.gastos set liquidacion_id = v_id
       where cobrar_a_propietario and fecha >= v_m2 and fecha < v_fin
         and unidad_id in (select u.id from public.unidades u
                             join public.propiedades pr on pr.id = u.propiedad_id
                            where pr.propietario_id = r.id);
    end if;
  end loop;
end $$;

-- ---------- Registro de acciones de ejemplo (action_log) ----------
-- Normalmente lo escriben las funciones (generate_charges, register_payment…). Aquí, unas filas de muestra.
select public.log_action('charges_generated', 'agent', 'system:cron', null, null, 5, null,
       jsonb_build_object('periodo', (select m0 from _m), 'creados', 6, 'ya_existian', 0, 'omitidos', 0));
select public.log_action('payment_registered', 'human', 'f0000000-0000-4000-8000-000000000001',
       'c1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 3, null,
       jsonb_build_object('monto', 8500, 'metodo', 'spei', 'con_comprobante', true));
select public.log_action('incident_created', 'agent', 'agent:n8n-mantenimiento',
       'c1000000-0000-4000-8000-000000000005', null, 2, null,
       jsonb_build_object('prioridad', 'alta', 'fotos', 2));
select public.log_action('expense_registered', 'human', 'f0000000-0000-4000-8000-000000000001',
       'c1000000-0000-4000-8000-000000000001', null, 4, null,
       jsonb_build_object('monto', 1850, 'categoria', 'mantenimiento', 'cobrar_a_propietario', true));
select public.log_action('settlement_paid', 'human', 'f0000000-0000-4000-8000-000000000001', null, null, 6, null,
       jsonb_build_object('propietario', 'a1000000-0000-4000-8000-000000000001', 'nota', 'ejemplo de la semilla'));

-- ---------- CLABE de referencia por contrato (mock: banco 999, plaza 001, cuenta consecutiva) ----------
create function pg_temp.clabe_mock(n integer) returns text language sql as $f$
  select base || public.calcular_digito_clabe(base)::text from (select '999001' || lpad(n::text, 11, '0') as base) b
$f$;
do $$
declare c record; n integer := 0;
begin
  for c in select id from public.contratos where estado = 'activo' order by id loop
    n := n + 1; perform public.assign_clabe(c.id, pg_temp.clabe_mock(n), 'mock');
  end loop;
end $$;

-- Un depósito sin contrato (CLABE desconocida): queda como pendiente de conciliación en Cobranza.
do $$ begin
  perform public.receive_payment_webhook('999001000000009991', 2500, 'MOCK-SEED-SINMATCH-001', 'spei', current_date, '{"ordenante":"[FICTICIO] Pago a una CLABE desconocida"}', 'seed');
end $$;

-- ---------- Colocación (Fase 5): Casa B Saltillo está en colocación con dos aplicantes ficticios ----------
update public.unidades set estado = 'en_colocacion' where id = 'c1000000-0000-4000-8000-000000000008';
insert into public.applicants (id, unidad_id, etapa, nombre, telefono, email, renta_propuesta, ingreso_mensual_declarado, ingreso_verificado,
                               empleador, antiguedad_meses, buro_resultado, referencias) values
  ('f1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000008', 'evaluacion', '[FICTICIO] Aplicante Uno', '8441110001', 'aplicante.uno@example.com',
   9000, 32000, true, '[FICTICIO] Empresa Demo SA', 30, 'sin_atrasos',
   '[{"nombre":"[FICTICIO] Ref Uno","telefono":"8441110011","relacion":"Laboral"},{"nombre":"[FICTICIO] Ref Dos","telefono":"8441110012","relacion":"Familiar"}]'),
  ('f1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000008', 'documentos', '[FICTICIO] Aplicante Dos', '8441110002', 'aplicante.dos@example.com',
   9000, 15000, false, null, 3, 'atrasos_graves',
   '[{"nombre":"[FICTICIO] Ref Tres","telefono":"8441110013","relacion":"Amistad"}]');

-- ---------- Fase 6: modelo comercial y garantía (ejemplos; no cambian los montos de las liquidaciones de la semilla) ----------
update public.propietarios set tipo_comision = 'porcentaje_con_tope', comision_tope = 5000, comision_colocacion = 4500 where id = 'a1000000-0000-4000-8000-000000000003';
update public.propietarios set comision_colocacion = 3000 where id = 'a1000000-0000-4000-8000-000000000001';
update public.contratos set proveedor_garantia = '[FICTICIO] Garantía Demo SA', poliza_numero = 'POL-DEMO-0001',
       poliza_vigencia = (current_date + 200) where id = 'e1000000-0000-4000-8000-000000000006';

drop table _m;
