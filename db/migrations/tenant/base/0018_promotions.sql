-- Promociones que se descuentan solas: «2 poleras por Bs 180» (un grupo de 2) o
-- «polera + sudadera por Bs 250» (un grupo por pieza).
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

create table promotions (
  id uuid primary key default gen_random_uuid(),
  -- Lo que lee el cliente en el carrito y en su pedido.
  name text not null,
  -- Lo que se paga por el conjunto completo, en BOB.
  price numeric(12, 2) not null check (price > 0),
  -- Primer y último día (hora de La Paz), los dos incluidos; null = sin límite.
  starts_on date,
  ends_on date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table promotion_groups (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references promotions (id) on delete cascade,
  quantity integer not null check (quantity between 1 and 50),
  -- 'selected' sin nada elegido (se borró la categoría) no vale para ningún producto,
  -- en vez de pasar a valer para todos.
  scope text not null check (scope in ('all', 'selected')),
  position integer not null default 0,
  unique (promotion_id, position)
);

create table promotion_targets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references promotion_groups (id) on delete cascade,
  product_id uuid references products (id) on delete cascade,
  -- Incluye sus subcategorías.
  category_id uuid references categories (id) on delete cascade,
  check (num_nonnulls(product_id, category_id) = 1),
  unique (group_id, product_id),
  unique (group_id, category_id)
);

create index promotion_targets_product_id_idx on promotion_targets (product_id);
create index promotion_targets_category_id_idx on promotion_targets (category_id);

-- Promociones aplicadas al vender, copiadas: [{ id, name, times, saving }]. Su suma ya está
-- en orders.discount.
alter table orders
  add column promotions jsonb not null default '[]'::jsonb check (jsonb_typeof(promotions) = 'array');

alter table promotions enable row level security;
alter table promotion_groups enable row level security;
alter table promotion_targets enable row level security;
