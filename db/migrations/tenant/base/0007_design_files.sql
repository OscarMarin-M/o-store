-- Diseños que el cliente sube para una línea del pedido (productos personalizables).
-- Lista variable por línea: [{"area": "front", "path": "<store>/designs/<uuid>.png", "name": "logo.png"}].
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table order_items
  add column designs jsonb not null default '[]';
