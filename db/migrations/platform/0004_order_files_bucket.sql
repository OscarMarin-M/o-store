-- Bucket privado para los archivos que suben los clientes con su pedido
-- (diseños para estampar): order-files/<store_id>/designs/...
-- Sin lectura pública: el admin y el cliente los ven con URLs firmadas de la API.
-- Storage rechaza archivos de más de 15 MB o de otro tipo.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'order-files',
  'order-files',
  false,
  15728640,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
