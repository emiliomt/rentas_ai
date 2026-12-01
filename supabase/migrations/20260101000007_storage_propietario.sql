-- =============================================================================
-- Anzu Rentas · Migración 7 · El propietario solo lee lo que el portal le muestra
-- Antes podía leer cualquier archivo de la carpeta de su unidad. Eso incluía los comprobantes de pago de
-- los inquilinos (transferencias con datos bancarios) y el PDF del contrato (datos personales del inquilino).
-- Ahora, con el mismo criterio que el portal (nombre del inquilino, sin teléfono/aval/contrato):
--   comprobantes/{unidad}/gastos/…   ✔ (gastos con comprobante)
--   incidencias/{unidad}/…           ✔ (fotos)
--   comprobantes/{unidad}/pagos/…    ✘      contratos/…   ✘      inquilinos/…   ✘
-- =============================================================================
drop policy anzu_propietario_lee_sus_archivos on storage.objects;

create policy anzu_propietario_lee_sus_archivos on storage.objects
  for select to authenticated
  using (
    public.storage_unidad_es_mia(name)
    and (
      bucket_id = 'incidencias'
      or (bucket_id = 'comprobantes' and split_part(name, '/', 2) = 'gastos')
    )
  );
