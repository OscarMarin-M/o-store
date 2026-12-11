-- Compras por lote (2026-12-10). Llega mercadería terminada y se anota cuánto costó
-- cada unidad: costo propio de la línea (p. ej. la prenda lisa) más la manufactura
-- (estampado, transporte…) por unidad o para todo el lote, repartida igual entre las
-- unidades. Registrarla suma el stock (movimientos con motivo 'purchase'); anularla lo resta.

create table purchases (
  id uuid primary key default gen_random_uuid(),
  number integer generated always as identity unique,
  purchased_on date not null,
  supplier text,
  note text,
  units integer not null check (units > 0),
  -- Costo total del lote en Bs (líneas + manufactura).
  total numeric(12, 2) not null check (total >= 0),
  -- Manufactura que tocó a cada unidad, en Bs.
  shared_per_unit numeric(12, 2) not null default 0,
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by_email text
);

create index purchases_purchased_on_idx on purchases (purchased_on desc, number desc);

create table purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases (id) on delete cascade,
  product_id uuid not null references products (id),
  variant_id uuid references product_variants (id) on delete set null,
  -- Copias: la variante puede cambiar o borrarse y la compra se conserva.
  product_name text not null,
  variant_label text,
  quantity integer not null check (quantity > 0),
  base_cost numeric(12, 2) not null default 0 check (base_cost >= 0),
  unit_cost numeric(12, 2) not null check (unit_cost >= 0),
  position integer not null
);

create index purchase_items_purchase_idx on purchase_items (purchase_id, position);
create index purchase_items_product_idx on purchase_items (product_id);

create table purchase_costs (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases (id) on delete cascade,
  concept text not null,
  amount numeric(12, 2) not null check (amount > 0),
  per_unit boolean not null,
  position integer not null
);

create index purchase_costs_purchase_idx on purchase_costs (purchase_id, position);

alter table stock_movements add column purchase_id uuid references purchases (id) on delete set null;
alter table stock_movements drop constraint stock_movements_reason_check;
alter table stock_movements add constraint stock_movements_reason_check
  check (reason in ('sale', 'cancel', 'order_edit', 'restock', 'count', 'loss', 'edit', 'purchase'));

alter table purchases enable row level security;
alter table purchase_items enable row level security;
alter table purchase_costs enable row level security;
