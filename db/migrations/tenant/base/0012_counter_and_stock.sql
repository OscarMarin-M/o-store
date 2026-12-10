-- Venta en mostrador y movimientos de stock.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

-- counter = venta en persona registrada en «Vender» (pagada y, si no hay nada
-- bajo pedido, entregada en el acto).
alter table orders drop constraint orders_channel_check;
alter table orders add constraint orders_channel_check check (channel in ('admin', 'online', 'counter'));

-- Orden de inserción de los eventos de un pedido: varios eventos de una misma
-- escritura comparten la hora y sin esto el historial podía salir desordenado.
alter table order_events add column seq bigint generated always as identity;

-- Cada cambio de stock con su motivo: ventas, cancelaciones, entradas de
-- mercadería, conteos, mermas y ediciones en la ficha. El historial empieza
-- con esta migración (no se reconstruye el pasado).
create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  -- Orden de inserción (desempate de created_at).
  seq bigint generated always as identity,
  product_id uuid not null references products (id) on delete cascade,
  -- null = producto sin variantes.
  variant_id uuid references product_variants (id) on delete set null,
  -- Copia de «M / Negro»: la variante puede borrarse y el historial se conserva.
  variant_label text,
  delta integer not null check (delta <> 0),
  stock_after integer not null check (stock_after >= 0),
  reason text not null check (reason in ('sale', 'cancel', 'order_edit', 'restock', 'count', 'loss', 'edit')),
  order_id uuid references orders (id) on delete set null,
  note text,
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now()
);

create index stock_movements_created_at_idx on stock_movements (created_at desc, seq desc);
create index stock_movements_product_idx on stock_movements (product_id, created_at desc);
