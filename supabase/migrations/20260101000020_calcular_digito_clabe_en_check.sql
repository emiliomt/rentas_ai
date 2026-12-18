-- =============================================================================
-- Anzu Rentas · Migración 20 · Completa la 19: clabe_valida() llama a calcular_digito_clabe()
--
-- Al EDITAR un contrato (UPDATE), el CHECK `contratos_clabe_valida` ejecuta clabe_valida(), que a su vez llama a
-- calcular_digito_clabe(). Esta segunda función también estaba revocada (migración 14), así que el UPDATE fallaba con
-- «permission denied for function calcular_digito_clabe» (42501). Es pura: solo calcula un dígito a partir de un texto.
-- =============================================================================
grant execute on function public.calcular_digito_clabe(text) to authenticated, service_role;
