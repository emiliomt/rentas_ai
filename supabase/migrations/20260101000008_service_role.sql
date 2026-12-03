-- =============================================================================
-- Anzu Rentas · Migración 8 · Privilegios explícitos de service_role
-- service_role salta RLS pero NO los privilegios de tabla. Los proyectos de Supabase suelen concederlos por defecto,
-- pero no es una garantía (cambia con la configuración de la Data API). Se declaran aquí para no depender de ello:
-- los usan la creación de accesos de propietarios, scripts/crear-admin.mjs, /api/health y los crons.
-- =============================================================================
grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
