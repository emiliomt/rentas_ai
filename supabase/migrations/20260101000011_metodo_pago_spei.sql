-- =============================================================================
-- Anzu Rentas · Migración 11 · Método de pago: SPEI y «otro»
-- 'transferencia' pasa a llamarse 'spei' (las filas existentes cambian solas) y se agrega 'otro'.
-- Va en su propia migración: un valor nuevo de enum no se puede usar en la misma transacción que lo agrega.
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
              where t.typname = 'metodo_pago' and e.enumlabel = 'transferencia') then
    alter type public.metodo_pago rename value 'transferencia' to 'spei';
  end if;
end $$;

alter type public.metodo_pago add value if not exists 'otro';
