-- Número de guía o código de la encomienda: se anota al marcar el pedido como
-- enviado y el cliente lo ve en su pedido (lo necesita para recoger en destino).
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table orders
  add column shipment_reference text;
