-- Ofertas: «precio antes», en la misma moneda que el precio. Si está puesto, la
-- tienda lo muestra tachado junto al precio (que es el que se cobra). La API
-- exige que sea mayor que el precio del producto y que el de cada variante.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table products
  add column compare_at_price numeric(12, 2) check (compare_at_price > 0);
