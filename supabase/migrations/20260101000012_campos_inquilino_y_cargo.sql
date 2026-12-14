-- =============================================================================
-- Anzu Rentas · Migración 12 · Datos para evaluar inquilinos y contador de recordatorios
-- Inquilinos: ingreso, empleo, buró y referencias (base de la evaluación de la Fase 5). Solo admin los ve
-- (el propietario no tiene política sobre `inquilinos`).
-- Cargos: cuántos recordatorios de cobranza se han enviado de ese cargo.
-- Repetible (if not exists).
-- =============================================================================
alter table public.inquilinos
  add column if not exists ingreso_mensual_declarado numeric(12,2)
    check (ingreso_mensual_declarado is null or ingreso_mensual_declarado >= 0),
  add column if not exists ingreso_verificado boolean not null default false,
  add column if not exists empleador text check (empleador is null or length(empleador) <= 200),
  add column if not exists antiguedad_meses integer check (antiguedad_meses is null or antiguedad_meses between 0 and 1200),
  -- null = sin consulta. sin_historial: no hay registro crediticio (no es un atraso).
  add column if not exists buro_resultado text
    check (buro_resultado is null or buro_resultado in ('sin_historial', 'sin_atrasos', 'atrasos_leves', 'atrasos_graves')),
  -- Arreglo de objetos {nombre, telefono, relacion}; la forma la valida la app (zod), la base exige un arreglo acotado.
  add column if not exists referencias jsonb not null default '[]'::jsonb
    check (jsonb_typeof(referencias) = 'array' and jsonb_array_length(referencias) <= 10);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inquilinos_ingreso_verificado_requiere_ingreso') then
    alter table public.inquilinos add constraint inquilinos_ingreso_verificado_requiere_ingreso
      check (not ingreso_verificado or ingreso_mensual_declarado is not null);
  end if;
end $$;

alter table public.cargos
  add column if not exists recordatorios_enviados integer not null default 0 check (recordatorios_enviados >= 0);
