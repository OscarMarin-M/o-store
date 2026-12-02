// Junta migraciones de tienda en db/sql-editor/pendiente.sql para ejecutarlas de
// una vez en el SQL Editor de Supabase (alternativa a `npx nx run api:migrate`).
//
//   node tools/sql-pendiente.mjs <esquema>:<base|módulo>:<archivo> ... platform:<archivo> ...
//   node tools/sql-pendiente.mjs tenant_poleras:apparel:0001_apparel.sql tenant_tcg:base:0004_orders.sql
//
// Cada migración se aplica con search_path al esquema de la tienda y queda en
// <esquema>.schema_migrations con la misma clave que usa MigrationRunner, así el
// ejecutor de la API no la repite. Si ya estaba registrada, se salta (el archivo
// se puede ejecutar varias veces). Si es de un módulo, además lo deja activo.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const items = process.argv.slice(2);
if (!items.length) {
  console.error('Indica al menos una migración: <esquema>:<base|módulo>:<archivo>');
  process.exit(1);
}

const out = [
  '-- Cambios pendientes para ejecutar de una vez en el SQL Editor de Supabase.',
  '-- Todo va en una transacción: si algo falla, no queda nada a medias.',
  '-- Cada migración se salta si ya está registrada: se puede ejecutar más de una vez.',
  '-- Generado con tools/sql-pendiente.mjs.',
  '',
  'begin;',
  '',
];

for (const item of items) {
  // Migración de platform: platform:<archivo>, registrada en platform.schema_migrations.
  if (item.startsWith('platform:')) {
    const name = item.slice('platform:'.length);
    const key = `platform/${name}`;
    const sql = readFileSync(join(root, 'db', 'migrations', 'platform', name), 'utf8').trim();
    out.push(
      `-- ==== platform: ${key} ====`,
      'do $bloque$',
      'begin',
      `  if not exists (select 1 from platform.schema_migrations where name = '${key}') then`,
      "    perform set_config('search_path', 'platform', true);",
      '    execute $migracion$',
      sql,
      '    $migracion$;',
      `    insert into platform.schema_migrations (name) values ('${key}');`,
      `    raise notice 'Aplicada ${key}';`,
      '  end if;',
      'end',
      '$bloque$;',
      '',
    );
    continue;
  }
  const [schema, scope, name] = item.split(':');
  if (!/^tenant_[a-z0-9_]+$/.test(schema ?? '') || !scope || !name) {
    console.error(`No entiendo «${item}»; usa <esquema>:<base|módulo>:<archivo>`);
    process.exit(1);
  }
  const folder = scope === 'base' ? 'tenant/base' : `tenant/modules/${scope}`;
  const key = `${folder}/${name}`;
  const sql = readFileSync(join(root, 'db', 'migrations', folder, name), 'utf8').trim();
  if (sql.includes('$migracion$')) {
    console.error(`${key} contiene $migracion$; cambia el delimitador del script`);
    process.exit(1);
  }
  // Solo se aplica si no está registrada: el archivo se puede ejecutar varias veces.
  out.push(
    `-- ==== ${schema}: ${key} ====`,
    'do $bloque$',
    'begin',
    `  if not exists (select 1 from ${schema}.schema_migrations where name = '${key}') then`,
    `    perform set_config('search_path', '${schema}', true);`,
    '    execute $migracion$',
    sql,
    '    $migracion$;',
    `    insert into ${schema}.schema_migrations (name) values ('${key}');`,
    `    raise notice 'Aplicada ${schema}: ${key}';`,
    '  end if;',
    'end',
    '$bloque$;',
  );
  if (scope !== 'base') {
    out.push(
      '-- El módulo queda activo en la tienda (si ya lo estaba, no cambia).',
      `update platform.stores set modules = array(select distinct unnest(modules || array['${scope}'])), updated_at = now()`,
      `  where schema_name = '${schema}';`,
    );
  }
  out.push('');
}
out.push('commit;', '');

const target = join(root, 'db', 'sql-editor', 'pendiente.sql');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, out.join('\n'));
console.log(`Escrito ${target}`);
