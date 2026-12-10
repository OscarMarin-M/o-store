-- Por dónde se hizo cada cosa: canal WhatsApp (Ota) para los pedidos y origen
-- de cada evento de pedido y movimiento de stock, para la bitácora diaria.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

-- whatsapp = el cliente compró con el enlace de carrito que le armó Ota.
alter table orders drop constraint orders_channel_check;
alter table orders add constraint orders_channel_check check (channel in ('admin', 'online', 'counter', 'whatsapp'));

-- online: el cliente en la tienda web; whatsapp: por Ota; admin: alguien del
-- equipo en el admin; counter: en «Vender»; system: automático (vencimientos).
alter table order_events add column origin text check (origin in ('online', 'whatsapp', 'admin', 'counter', 'system'));
alter table stock_movements add column origin text check (origin in ('online', 'whatsapp', 'admin', 'counter', 'system'));

-- Lo anterior se deduce: con usuario fue el equipo (en el mostrador si el pedido
-- es de mostrador); sin usuario, la creación y las notas las hizo el cliente y
-- los cambios de estado fueron automáticos.
update order_events e
set origin = case
  when e.actor_id is not null then case when o.channel = 'counter' then 'counter' else 'admin' end
  when e.type in ('created', 'note') then 'online'
  else 'system'
end
from orders o
where o.id = e.order_id;

update stock_movements m
set origin = case
  when m.created_by is not null then
    case when exists (select 1 from orders o where o.id = m.order_id and o.channel = 'counter') then 'counter' else 'admin' end
  when m.reason = 'sale' then 'online'
  else 'system'
end;

alter table order_events alter column origin set not null;
alter table stock_movements alter column origin set not null;

-- La bitácora pide los eventos de un día.
create index order_events_created_at_idx on order_events (created_at);
