-- Prendas lisas (decisión de Oscar 2026-12-22): el proveedor cobra distinto por
-- tipo de prenda, bolsillo y talla (p. ej. sudadera M a Bs 210 la docena, L a 220).
-- Compras por lote propone con esta tabla el costo de compra de cada línea.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

-- Bolsillo canguro del producto (campo `pocket` del módulo; solo sudaderas).
alter table apparel_products add column pocket boolean not null default false;

create table apparel_blank_prices (
  id uuid primary key default gen_random_uuid(),
  -- Valor del campo `garment` del módulo (tshirt, hoodie, sweatshirt…).
  garment text not null,
  pocket boolean not null default false,
  -- Talla tal como se escribe en las variantes (S, M, L…).
  size text not null,
  -- Precio del paquete: Bs 210 la docena = pack_price 210 y pack_size 12.
  pack_price numeric(12, 2) not null check (pack_price >= 0),
  pack_size integer not null default 1 check (pack_size between 1 and 1000),
  updated_at timestamptz not null default now(),
  unique (garment, pocket, size)
);

alter table apparel_blank_prices enable row level security;
