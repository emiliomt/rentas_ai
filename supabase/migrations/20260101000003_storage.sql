-- =============================================================================
-- Anzu Rentas · Migración 3 · Buckets privados + políticas de Storage
-- Convención de paths (el primer segmento decide quién puede leer):
--   comprobantes/{unidad_id}/pagos/{uuid}-{archivo}
--   comprobantes/{unidad_id}/gastos/{uuid}-{archivo}
--   contratos/{unidad_id}/{uuid}-{archivo}
--   incidencias/{unidad_id}/{uuid}-{archivo}
--   inquilinos/{inquilino_id}/{uuid}-{archivo}     ← solo admin (avales con datos personales)
-- Todo se sirve con signed URLs de vida corta; ningún bucket es público.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('comprobantes', 'comprobantes', false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
  ('contratos',    'contratos',    false, 10485760, array['application/pdf']),
  ('incidencias',  'incidencias',  false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic']),
  ('inquilinos',   'inquilinos',   false, 10485760,
     array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

-- ¿El primer segmento del path es una unidad del propietario actual? (UUID inválido → false)
create function public.storage_unidad_es_mia(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.unidad_es_mia(split_part(p_name, '/', 1)::uuid)
    else false
  end
$$;
revoke all on function public.storage_unidad_es_mia(text) from public, anon;
grant execute on function public.storage_unidad_es_mia(text) to authenticated;

create policy anzu_admin_all on storage.objects
  for all to authenticated
  using (bucket_id in ('comprobantes','contratos','incidencias','inquilinos') and (select public.is_admin()))
  with check (bucket_id in ('comprobantes','contratos','incidencias','inquilinos') and (select public.is_admin()));

create policy anzu_propietario_lee_sus_archivos on storage.objects
  for select to authenticated
  using (bucket_id in ('comprobantes','contratos','incidencias') and public.storage_unidad_es_mia(name));
