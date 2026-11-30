-- =============================================================================
-- Anzu Rentas · Migración 4 · El estado de la unidad sigue al contrato activo
--   con contrato 'activo'            → unidad 'rentada'
--   sin contrato activo y 'rentada'  → unidad 'vacia'
--   'mantenimiento' y 'vacia' sin contrato activo no se tocan
-- Vive en la base para que valga igual desde la app, un cron o el SQL editor.
-- =============================================================================
create function public.trg_sync_estado_unidad() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_unidad uuid;
begin
  for v_unidad in
    select distinct u from unnest(array[
      case when tg_op <> 'INSERT' then old.unidad_id end,
      case when tg_op <> 'DELETE' then new.unidad_id end
    ]) as u where u is not null
  loop
    if exists (select 1 from public.contratos where unidad_id = v_unidad and estado = 'activo') then
      update public.unidades set estado = 'rentada' where id = v_unidad and estado <> 'rentada';
    else
      update public.unidades set estado = 'vacia' where id = v_unidad and estado = 'rentada';
    end if;
  end loop;
  return null;
end $$;

create trigger trg_sync_estado_unidad
  after insert or update of estado, unidad_id or delete on public.contratos
  for each row execute function public.trg_sync_estado_unidad();

revoke all on function public.trg_sync_estado_unidad() from public, anon, authenticated;
