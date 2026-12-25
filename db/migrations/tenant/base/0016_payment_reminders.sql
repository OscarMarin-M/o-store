-- Rescatar pedidos sin pagar (decisión de Oscar 2026-12-24): se cancelan solos al
-- vencer; antes se le puede escribir al cliente o darle más tiempo.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table orders
  -- Última vez que el equipo le recordó el pago por WhatsApp.
  add column payment_reminded_at timestamptz,
  -- Nuevo vencimiento si se le dio más tiempo; null = el plazo normal de Ajustes.
  add column hold_until timestamptz;
