-- Fotos por color: qué valor de la opción de fotos (la primera que no es talla,
-- p. ej. Color) muestra cada foto, como { "<ruta>": "Negro" }. Una foto que no
-- está en el objeto vale para todos los valores.
-- Se aplica dentro del esquema tenant_<slug> (search_path), sin calificar nombres.

alter table products
  add column image_values jsonb not null default '{}'::jsonb;
