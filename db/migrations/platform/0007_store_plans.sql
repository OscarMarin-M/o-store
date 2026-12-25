-- Lo que cada tienda paga por usar la plataforma. En tablas aparte de `stores`: una tienda
-- sin plan (las propias de Oscar) simplemente no tiene fila.

create table store_plans (
  store_id uuid primary key references stores (id) on delete cascade,
  name text not null,
  monthly_amount numeric(12, 2) not null check (monthly_amount > 0),
  -- Último día cubierto, incluido.
  paid_until date not null,
  updated_at timestamptz not null default now()
);

create table store_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  paid_on date not null,
  -- Hasta cuándo estaba pagado antes y después: anular el último pago vuelve a la primera.
  previous_until date not null,
  paid_until date not null check (paid_until > previous_until),
  reference text,
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now()
);

create index store_payments_store_id_idx on store_payments (store_id, created_at desc);

-- Solo la API (dueña de las tablas) llega a estos datos, igual que en 0001.
alter table store_plans enable row level security;
alter table store_payments enable row level security;
