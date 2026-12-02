-- Pedidos, clientes creados por la tienda y productos bajo pedido.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

-- ---- Productos bajo pedido: se fabrican al comprar, no llevan stock ----

alter table products add column made_to_order boolean not null default false;

-- ---- Clientes ----

-- Un cliente puede no tener cuenta: lo registra la tienda al vender por WhatsApp
-- o en persona. Si después crea su cuenta con el mismo correo, se enlaza.
alter table customers alter column user_id drop not null;
alter table customers
  add column email text,
  -- Para la factura: NIT o CI y razón social.
  add column document_number text,
  add column business_name text,
  -- Nota interna de la tienda.
  add column notes text;

create unique index customers_email_key on customers (lower(email)) where email is not null;

-- Misma expresión que usa la API al buscar; si cambia una, cambiar la otra.
create index customers_search_idx on customers using gin (
  search_text(name || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '') || ' ' || coalesce(document_number, ''))
  extensions.gin_trgm_ops
);

-- ---- Pedidos ----

-- Número correlativo de la tienda (#0001). Una secuencia no repite aunque se
-- creen dos pedidos a la vez; puede dejar huecos si una creación falla.
create sequence order_number_seq;

create table orders (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique default nextval('order_number_seq'),
  status text not null default 'pending_payment' check (status in (
    'pending_payment', 'paid', 'preparing', 'ready_for_pickup', 'shipped', 'delivered', 'cancelled'
  )),
  -- Sube con cada cambio: dos personas editando a la vez no se pisan.
  version integer not null default 1,
  -- admin = venta registrada por la tienda; online = tienda pública.
  channel text not null default 'admin' check (channel in ('admin', 'online')),
  customer_id uuid references customers (id) on delete set null,
  -- Contacto y facturación copiados al pedido: si el cliente cambia sus datos,
  -- el pedido conserva los de la compra.
  customer_name text not null,
  customer_phone text,
  customer_email text,
  billing_document text,
  billing_name text,
  delivery_type text not null default 'pickup' check (delivery_type in ('pickup', 'delivery')),
  delivery_city text,
  delivery_address text,
  -- Importes en BOB.
  delivery_cost numeric(12, 2) not null default 0 check (delivery_cost >= 0),
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  discount numeric(12, 2) not null default 0 check (discount >= 0),
  total numeric(12, 2) not null check (total >= 0),
  -- BOB por dólar usado si algún producto tenía precio en USD.
  exchange_rate numeric(10, 4),
  payment_method text check (payment_method in ('qr', 'cash', 'transfer', 'card', 'other')),
  paid_at timestamptz,
  customer_note text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_status_idx on orders (status);
create index orders_customer_id_idx on orders (customer_id);
create index orders_created_at_idx on orders (created_at);
-- Misma expresión que usa la API al buscar; si cambia una, cambiar la otra.
create index orders_search_idx on orders using gin (
  search_text(customer_name || ' ' || coalesce(customer_phone, '') || ' ' || coalesce(customer_email, ''))
  extensions.gin_trgm_ops
);

create table order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  -- Los productos no se borran (se archivan), pero las variantes sí: lo vendido
  -- queda copiado en las columnas siguientes.
  product_id uuid references products (id) on delete set null,
  variant_id uuid references product_variants (id) on delete set null,
  code text not null,
  name text not null,
  variant_label text,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total >= 0),
  original_price numeric(12, 2) not null,
  original_currency text not null check (original_currency in ('BOB', 'USD')),
  -- false = bajo pedido: no descontó stock y no lo devuelve al cancelar.
  stock_tracked boolean not null default true,
  notes text,
  position integer not null default 0
);

create index order_items_order_id_idx on order_items (order_id);
create index order_items_product_id_idx on order_items (product_id);

-- Historial: quién hizo qué y cuándo.
create table order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  type text not null check (type in ('created', 'status', 'updated', 'note')),
  from_status text,
  to_status text,
  message text,
  actor_id uuid,
  actor_email text,
  created_at timestamptz not null default now()
);

create index order_events_order_id_idx on order_events (order_id, created_at);

alter table orders enable row level security;
alter table order_items enable row level security;
alter table order_events enable row level security;
