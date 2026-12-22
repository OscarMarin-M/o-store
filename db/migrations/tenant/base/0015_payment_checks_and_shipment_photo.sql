-- Pagos más seguros y guía de encomienda con foto (decisión de Oscar 2026-12-22).
-- Un comprobante es una imagen y se puede editar: por sí solo no prueba el pago.
-- Estas columnas impiden reusar uno en otro pedido; el dueño confirma el pago
-- solo después de ver el dinero en su banco.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table orders
  -- N.º de transacción del banco, normalizado (mayúsculas, solo letras y cifras).
  -- Lo escribe el cliente al subir el comprobante o el equipo al confirmar el pago.
  add column payment_reference text,
  -- Huella sha256 del archivo del comprobante.
  add column payment_proof_sha256 text,
  -- Foto de la guía de la encomienda (bucket privado order-files:
  -- <store_id>/shipments/<order_id>/<uuid>.<ext>) y mensaje para el cliente.
  add column shipment_photo_path text,
  add column shipment_note text;

-- Ni el mismo n.º de transacción ni el mismo archivo sirven para dos pedidos vivos.
create unique index orders_payment_reference_key on orders (payment_reference)
  where payment_reference is not null and status <> 'cancelled';
create unique index orders_payment_proof_sha256_key on orders (payment_proof_sha256)
  where payment_proof_sha256 is not null and status <> 'cancelled';
