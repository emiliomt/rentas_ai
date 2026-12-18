-- Aprobación de gastos grandes también desde el portal (con sesión de propietario), además del enlace de un solo uso.
-- Misma regla y misma tabla de estado: la decisión vive en gastos.aprobacion, así que no puede decidirse dos veces
-- (la segunda vía ve «ya no está pendiente»). Los enlaces abiertos del gasto quedan invalidados (decision = 'reemplazado')
-- y la decisión se registra en action_log con canal = 'portal'.
create function public.decide_expense_approval_owner(p_gasto_id uuid, p_decision text, p_nota text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_mio uuid; g record; v_quien text; v_nota text;
begin
  v_mio := public.mi_propietario_id();
  if v_mio is null then raise exception 'Solo el propietario puede decidir este gasto' using errcode = 'P0001'; end if;
  if p_decision not in ('aprobar', 'rechazar') then raise exception 'Decisión no válida' using errcode = 'P0001'; end if;
  select ga.id, ga.unidad_id, ga.monto, ga.aprobacion, ga.liquidacion_id, pr.propietario_id into g
    from public.gastos ga join public.unidades u on u.id = ga.unidad_id join public.propiedades pr on pr.id = u.propiedad_id
   where ga.id = p_gasto_id for update of ga;
  -- Un gasto de otro propietario se trata como inexistente (no revela que existe).
  if not found or g.propietario_id <> v_mio then raise exception 'El gasto no existe' using errcode = 'P0001'; end if;
  if g.aprobacion <> 'pendiente_aprobacion_propietario' or g.liquidacion_id is not null then
    raise exception 'Este gasto ya no está pendiente de aprobación' using errcode = 'P0001';
  end if;
  v_quien := 'owner:' || v_mio::text;
  v_nota := left(nullif(btrim(coalesce(p_nota, '')), ''), 500);
  if p_decision = 'aprobar' then
    update public.gastos set aprobacion = 'aprobado', aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = v_nota where id = g.id;
  else
    update public.gastos set aprobacion = 'rechazado', cobrar_a_propietario = false, aprobacion_por = v_quien, aprobacion_en = now(), aprobacion_nota = v_nota where id = g.id;
  end if;
  -- Ningún enlace pendiente de este gasto puede usarse después.
  update public.aprobaciones_gasto set usada_en = now(), decision = 'reemplazado' where gasto_id = g.id and usada_en is null;
  perform public.log_action(case when p_decision = 'aprobar' then 'expense_approved' else 'expense_rejected' end, 'human', v_quien,
    g.unidad_id, null, null, v_quien,
    jsonb_build_object('gasto_id', g.id, 'monto', g.monto, 'nota', v_nota, 'canal', 'portal'));
  return case when p_decision = 'aprobar' then 'aprobado' else 'rechazado' end;
end $$;

revoke all on function public.decide_expense_approval_owner(uuid, text, text) from public, anon, authenticated, service_role, agent;
grant execute on function public.decide_expense_approval_owner(uuid, text, text) to authenticated;
