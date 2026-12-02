-- Identidad pública de la tienda, editable desde el admin (Logo y colores):
-- lema, redes, WhatsApp de contacto e icono de la pestaña del navegador.

alter table stores
  add column tagline text,
  -- Usuarios sin @: o.store
  add column instagram text,
  add column tiktok text,
  -- Número de WhatsApp de la tienda, como se escribe: 71234567 o +591 71234567.
  add column whatsapp text,
  -- Icono cuadrado (favicon) en store-assets/<store_id>/...
  add column icon_path text;
