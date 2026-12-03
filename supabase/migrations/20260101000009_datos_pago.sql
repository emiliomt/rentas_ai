-- =============================================================================
-- Anzu Rentas · Migración 9 · Datos de pago para los recordatorios
-- Texto libre (banco, CLABE, beneficiario…) que se agrega al mensaje de WhatsApp de cobranza.
-- Es repetible (if not exists): puedes ejecutarla sola en una base que ya tenía las migraciones 1–8.
-- Se edita en /admin/configuracion. No es secreto: son datos de depósito que ya se comparten con el inquilino.
-- =============================================================================
alter table public.configuracion
  add column if not exists datos_pago text check (datos_pago is null or length(datos_pago) <= 500);
