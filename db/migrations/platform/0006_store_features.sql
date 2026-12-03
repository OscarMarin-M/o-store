-- Opciones de cada tienda que se activan aparte (no son módulos de producto):
-- hoy solo 'team' (Equipo: varias personas con acceso). Vacío = ninguna.

alter table platform.stores
  add column features text[] not null default '{}';
