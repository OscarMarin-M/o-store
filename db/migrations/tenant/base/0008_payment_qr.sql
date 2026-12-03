-- Pago con QR manual: la tienda publica la imagen del QR de su banco y unas
-- instrucciones; el cliente paga desde su app y sube el comprobante, que la
-- tienda revisa antes de marcar el pedido como pagado.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table settings
  -- Ruta en store-assets (público): <store_id>/payments/<uuid>.<ext>. Null = sin QR.
  add column payment_qr_path text,
  -- Titular, banco, qué poner en la glosa… Se muestra junto al QR.
  add column payment_instructions text;

alter table orders
  -- Comprobante que subió el cliente (bucket privado order-files):
  -- <store_id>/proofs/<order_id>/<uuid>.<ext>.
  add column payment_proof_path text,
  add column payment_proof_at timestamptz;
