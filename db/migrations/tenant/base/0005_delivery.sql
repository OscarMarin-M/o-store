-- Formas de entrega de la tienda, vencimiento de pedidos sin pagar y enlace
-- privado para que un cliente invitado siga su pedido.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

-- ---- Formas de entrega ----

create table delivery_methods (
  id uuid primary key default gen_random_uuid(),
  -- Lo que ve el cliente: "Envío en La Paz", "Encomienda a todo el país".
  name text not null,
  type text not null check (type in ('pickup', 'delivery')),
  -- Plazo o condiciones: "Entrega en 24 a 48 horas".
  description text,
  -- Solo en recojo: dónde y cuándo.
  pickup_address text,
  -- Precio si no tiene zonas, en BOB.
  price numeric(12, 2) not null default 0 check (price >= 0),
  -- Envío gratis cuando el subtotal llega a este monto.
  free_from numeric(12, 2) check (free_from > 0),
  -- Pide la ciudad de destino (encomienda a otros departamentos).
  asks_city boolean not null default false,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Zonas con precio propio (Zona Sur, El Alto…). Con zonas, el cliente elige una.
create table delivery_zones (
  id uuid primary key default gen_random_uuid(),
  method_id uuid not null references delivery_methods (id) on delete cascade,
  name text not null,
  price numeric(12, 2) not null check (price >= 0),
  position integer not null default 0,
  unique (method_id, name)
);

create index delivery_zones_method_id_idx on delivery_zones (method_id);

-- ---- Pedidos ----

alter table orders
  -- Forma y zona elegidas, copiadas: si la tienda las cambia, el pedido conserva las suyas.
  add column delivery_method_id uuid references delivery_methods (id) on delete set null,
  add column delivery_method_name text,
  add column delivery_zone_name text,
  -- Huella (sha256) del enlace privado del cliente; el enlace en sí no se guarda.
  add column access_token_hash text unique;

-- ---- Ajustes ----

-- Horas que espera un pedido de la tienda online sin pagar antes de cancelarse
-- solo (y devolver su stock). null = no vence.
alter table settings
  add column unpaid_order_hours integer default 24 check (unpaid_order_hours between 1 and 720);

alter table delivery_methods enable row level security;
alter table delivery_zones enable row level security;
