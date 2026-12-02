-- Encomienda: el cliente elige la empresa de transporte y paga el flete al
-- recoger (por pagar); la tienda cobra su comisión de envío (el precio de la forma).
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table delivery_methods
  add column asks_carrier boolean not null default false;

alter table orders
  -- Empresa de transporte que eligió el cliente (Trans Copacabana, Bolívar…).
  add column delivery_carrier text;
