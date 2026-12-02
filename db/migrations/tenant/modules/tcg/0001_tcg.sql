-- Módulo tcg (cartas coleccionables). Las columnas salen de TCG_MODULE
-- (libs/shared/contracts/src/modules/tcg.ts): clave camelCase = columna snake_case.
-- Estado, idioma y edición son variantes del producto, no columnas.

create table tcg_products (
  product_id uuid primary key references products (id) on delete cascade,
  game text,
  kind text,
  card_type text,
  set_name text,
  print_code text,
  rarity text,
  updated_at timestamptz not null default now()
);

create index tcg_products_kind_idx on tcg_products (kind);
create index tcg_products_rarity_idx on tcg_products (rarity);
create index tcg_products_print_code_idx on tcg_products (print_code);

alter table tcg_products enable row level security;
