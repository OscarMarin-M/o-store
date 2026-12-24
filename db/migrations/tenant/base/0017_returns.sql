-- Cambios y devoluciones (decisión de Oscar 2026-12-24). Un pedido ya entregado no se
-- edita: lo que vuelve y lo que se lleva a cambio se guarda aparte, con su dinero, y
-- cuenta en Reportes el día en que se hizo.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

create table order_returns (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  -- Lo que pagó por lo que devuelve (con su parte del descuento) y lo que cuesta lo que se lleva.
  returned_total numeric(12, 2) not null check (returned_total >= 0),
  taken_total numeric(12, 2) not null check (taken_total >= 0),
  -- taken_total − returned_total: positivo, paga el cliente; negativo, se le devuelve.
  difference numeric(12, 2) not null,
  payment_method text check (payment_method in ('qr', 'cash', 'transfer', 'card', 'other')),
  exchange_rate numeric(12, 4),
  note text,
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now(),
  check (difference = 0 or payment_method is not null)
);

create index order_returns_order_idx on order_returns (order_id, created_at);
create index order_returns_created_at_idx on order_returns (created_at);

create table order_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references order_returns (id) on delete cascade,
  kind text not null check (kind in ('returned', 'taken')),
  -- De dónde sale lo que devuelve: una línea del pedido o algo que se llevó en un cambio anterior.
  order_item_id uuid references order_items (id) on delete cascade,
  taken_item_id uuid references order_return_items (id) on delete cascade,
  -- Solo en lo devuelto: vuelve al stock o está dañado (merma).
  condition text check (condition in ('restock', 'damaged')),
  product_id uuid references products (id) on delete set null,
  variant_id uuid references product_variants (id) on delete set null,
  -- Copias: el producto puede cambiar o borrarse y el cambio se conserva.
  code text not null,
  name text not null,
  variant_label text,
  -- Precio de lista por unidad; el total ya lleva su parte del descuento del pedido.
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total >= 0),
  stock_tracked boolean not null,
  position integer not null,
  check ((kind = 'returned') = (condition is not null)),
  check ((kind = 'returned') = (num_nonnulls(order_item_id, taken_item_id) = 1))
);

create index order_return_items_return_idx on order_return_items (return_id, position);
create index order_return_items_product_idx on order_return_items (product_id);

alter table stock_movements add column return_id uuid references order_returns (id) on delete set null;
alter table stock_movements drop constraint stock_movements_reason_check;
alter table stock_movements add constraint stock_movements_reason_check
  check (reason in ('sale', 'cancel', 'order_edit', 'restock', 'count', 'loss', 'edit', 'purchase', 'return', 'exchange'));

alter table order_events drop constraint order_events_type_check;
alter table order_events add constraint order_events_type_check
  check (type in ('created', 'status', 'updated', 'note', 'return'));

alter table order_returns enable row level security;
alter table order_return_items enable row level security;
