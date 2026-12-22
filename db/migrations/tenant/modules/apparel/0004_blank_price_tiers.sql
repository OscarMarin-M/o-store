-- Prendas lisas con precio por unidad y por docena (decisión de Oscar 2026-12-22):
-- en una compra, cada docena completa de una talla va a precio docena y lo que
-- sobra a precio unidad. Sustituye el «precio del paquete» de 0003.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table apparel_blank_prices
  add column unit_price numeric(12, 2) check (unit_price >= 0),
  add column dozen_price numeric(12, 2) check (dozen_price >= 0);

-- Lo ya guardado: un paquete de 12 es el precio docena; cualquier otro, precio por unidad.
update apparel_blank_prices set dozen_price = pack_price where pack_size = 12;
update apparel_blank_prices set unit_price = round(pack_price / pack_size, 2) where pack_size <> 12;

alter table apparel_blank_prices
  drop column pack_price,
  drop column pack_size,
  add constraint apparel_blank_prices_some_price check (unit_price is not null or dozen_price is not null);
