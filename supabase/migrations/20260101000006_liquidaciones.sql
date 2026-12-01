-- =============================================================================
-- Anzu Rentas · Migración 6 · Liquidaciones
--   · v_pagos_liquidables / v_gastos_liquidables: movimientos por propietario, con RLS del que consulta
--     (security_invoker). Son la ÚNICA definición de qué entra en una liquidación y alimentan también el portal.
--   · marcar_liquidacion_pagada(): cierra la liquidación de forma atómica: verifica que el borrador siga
--     vigente (mismos totales que los movimientos actuales), estampa pagos y gastos y la marca pagada.
-- Regla de alcance (base efectivo): entra todo pago/gasto cobrable SIN liquidar con fecha anterior al fin
-- del periodo. Así un movimiento capturado tarde nunca queda huérfano: cae en la siguiente liquidación abierta.
-- =============================================================================
create view public.v_pagos_liquidables with (security_invoker = true) as
select p.id as pago_id, p.fecha, p.monto, p.metodo, p.comprobante_path, p.liquidacion_id,
       pr.propietario_id, pr.nombre as propiedad, u.identificador as unidad, u.id as unidad_id,
       ca.periodo as periodo_cargo, co.id as contrato_id
  from public.pagos p
  join public.cargos ca      on ca.id = p.cargo_id
  join public.contratos co   on co.id = ca.contrato_id
  join public.unidades u     on u.id = co.unidad_id
  join public.propiedades pr on pr.id = u.propiedad_id;
-- Sin datos del inquilino a propósito: el propietario no puede leer `inquilinos` y la vista debe servir a ambos roles.

create view public.v_gastos_liquidables with (security_invoker = true) as
select g.id as gasto_id, g.fecha, g.concepto, g.categoria, g.monto, g.proveedor, g.comprobante_path,
       g.cobrar_a_propietario, g.liquidacion_id,
       pr.propietario_id, pr.nombre as propiedad, u.identificador as unidad, u.id as unidad_id
  from public.gastos g
  join public.unidades u     on u.id = g.unidad_id
  join public.propiedades pr on pr.id = u.propiedad_id;

grant select on public.v_pagos_liquidables, public.v_gastos_liquidables to authenticated;

create function public.marcar_liquidacion_pagada(p_id uuid, p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.liquidaciones;
  v_fin date;
  v_cobrado numeric;
  v_gastos numeric;
  v_pendiente date;
begin
  if not public.is_admin() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  select * into l from public.liquidaciones where id = p_id for update;
  if not found then
    raise exception 'La liquidación no existe' using errcode = 'check_violation';
  end if;
  if l.estado = 'pagada' then
    raise exception 'La liquidación ya está pagada' using errcode = 'check_violation';
  end if;
  if p_fecha is null or p_fecha > public.hoy_mx() then
    raise exception 'La fecha de pago de la liquidación no puede ser futura' using errcode = 'check_violation';
  end if;

  -- El arrastre de saldos exige cerrar en orden.
  select min(periodo) into v_pendiente from public.liquidaciones
   where propietario_id = l.propietario_id and estado = 'borrador' and periodo < l.periodo;
  if v_pendiente is not null then
    raise exception 'Cierra primero la liquidación pendiente de %', to_char(v_pendiente, 'YYYY-MM')
      using errcode = 'check_violation';
  end if;

  v_fin := (l.periodo + interval '1 month')::date;

  -- Bloquea los movimientos candidatos mientras se verifica y estampa.
  perform 1 from public.pagos where id in (
    select pago_id from public.v_pagos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null) for update;
  perform 1 from public.gastos where id in (
    select gasto_id from public.v_gastos_liquidables
     where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario) for update;

  select coalesce(sum(monto), 0) into v_cobrado from public.v_pagos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null;
  select coalesce(sum(monto), 0) into v_gastos from public.v_gastos_liquidables
   where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario;

  if v_cobrado <> l.rentas_cobradas or v_gastos <> l.gastos then
    raise exception 'La liquidación está desactualizada (hay movimientos nuevos o modificados): recalcúlala antes de marcarla pagada'
      using errcode = 'check_violation';
  end if;

  update public.pagos set liquidacion_id = l.id
   where id in (select pago_id from public.v_pagos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null);
  update public.gastos set liquidacion_id = l.id
   where id in (select gasto_id from public.v_gastos_liquidables
                 where propietario_id = l.propietario_id and fecha < v_fin and liquidacion_id is null and cobrar_a_propietario);

  update public.liquidaciones
     set estado = 'pagada', fecha_pago = p_fecha, pagada_por = auth.uid()
   where id = l.id;
end $$;

revoke all on function public.marcar_liquidacion_pagada(uuid, date) from public, anon;
grant execute on function public.marcar_liquidacion_pagada(uuid, date) to authenticated; -- valida is_admin() adentro
