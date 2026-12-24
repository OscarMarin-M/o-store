-- Gastos del negocio que no son mercadería (alquiler, publicidad, sueldos…). Con la ganancia
-- de las ventas dicen lo que queda de verdad en el mes. Lo que cuestan los productos va en
-- Compras (purchases) y ya se descuenta en la ganancia: no se repite aquí.

create table expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null,
  category text not null check (category in ('rent', 'utilities', 'salaries', 'advertising', 'transport', 'packaging', 'tools', 'taxes', 'other')),
  detail text,
  amount numeric(12, 2) not null check (amount > 0),
  -- Se repite cada mes: se ofrece copiarlo al siguiente.
  monthly boolean not null default false,
  -- De qué gasto del mes anterior salió. Único: copiar dos veces no lo duplica.
  copied_from uuid unique references expenses (id) on delete set null,
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index expenses_spent_on_idx on expenses (spent_on desc);

alter table expenses enable row level security;
