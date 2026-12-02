-- Módulo apparel (ropa personalizada). Las columnas de apparel_products salen de
-- APPAREL_MODULE (libs/shared/contracts/src/modules/apparel.ts): clave camelCase
-- = columna snake_case. Los valores de las listas los valida la API.

create table apparel_size_guides (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  -- Columnas de la tabla: {Ancho de pecho, Largo}.
  measures text[] not null default '{}',
  -- Filas, en cm: [{"size": "M", "values": [52, 72]}], en el orden de measures.
  rows jsonb not null default '[]',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table apparel_products (
  product_id uuid primary key references products (id) on delete cascade,
  garment text,
  fit text,
  material text,
  weight_gsm integer check (weight_gsm > 0),
  print_methods text[] not null default '{}',
  customizable boolean not null default false,
  print_areas text[] not null default '{}',
  size_guide_id uuid references apparel_size_guides (id) on delete set null,
  care text,
  updated_at timestamptz not null default now()
);

create index apparel_products_garment_idx on apparel_products (garment);
create index apparel_products_fit_idx on apparel_products (fit);
create index apparel_products_print_methods_idx on apparel_products using gin (print_methods);
create index apparel_products_size_guide_id_idx on apparel_products (size_guide_id);

alter table apparel_size_guides enable row level security;
alter table apparel_products enable row level security;
