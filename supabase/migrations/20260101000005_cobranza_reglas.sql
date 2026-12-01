-- =============================================================================
-- Anzu Rentas · Migración 5 · Reglas de cobranza e incidencias
--   · Un pago no puede exceder el saldo de su cargo (bloquea la fila del cargo: sin carreras).
--   · incidencias.resuelta_en se fija sola al resolver/cerrar y se limpia al reabrir.
-- =============================================================================
create function public.trg_pago_no_excede() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_monto numeric; v_otros numeric;
begin
  select monto into v_monto from public.cargos where id = new.cargo_id for update;
  select coalesce(sum(monto), 0) into v_otros from public.pagos where cargo_id = new.cargo_id and id <> new.id;
  if v_otros + new.monto > v_monto then
    raise exception 'El pago excede el saldo del cargo (saldo disponible: %)', to_char(v_monto - v_otros, 'FM999,999,990.00')
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger trg_pago_no_excede before insert or update of monto, cargo_id on public.pagos
  for each row execute function public.trg_pago_no_excede();

create function public.trg_incidencia_resuelta() returns trigger
language plpgsql as $$
begin
  if new.estado in ('resuelta', 'cerrada') then
    new.resuelta_en := coalesce(new.resuelta_en, public.hoy_mx());
  else
    new.resuelta_en := null;
  end if;
  return new;
end $$;

create trigger trg_incidencia_resuelta before insert or update of estado on public.incidencias
  for each row execute function public.trg_incidencia_resuelta();

revoke all on function public.trg_pago_no_excede(), public.trg_incidencia_resuelta() from public, anon, authenticated;
