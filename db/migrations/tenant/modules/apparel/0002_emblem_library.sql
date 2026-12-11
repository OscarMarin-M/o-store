-- Biblioteca de emblemas (2026-12-10): un emblema se guarda sin crear productos.
-- image_path: el PNG ya limpio (fondo quitado) en store-assets; es el que va a las
-- fotos compuestas y al taller. Archivar lo saca de la lista sin tocar productos.

create table apparel_emblems (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  image_path text not null,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create index apparel_emblems_active_idx on apparel_emblems (created_at desc) where archived_at is null;

alter table apparel_emblems enable row level security;
