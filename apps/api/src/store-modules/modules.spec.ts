import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APPAREL_MODULE,
  MODULES,
  MODULE_FILTERS,
  STORE_MODULES,
  TCG_MODULE,
  fieldColumn,
  moduleDataSchema,
  moduleFiltersSchema,
  productModulesSchema,
} from '@o-stores/contracts';
import { describe, expect, it } from 'vitest';
import { moduleFieldOfConstraint } from './module-data';

const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations/tenant/modules', import.meta.url));

/** SQL de todas las migraciones de un módulo, juntas. */
function moduleSql(id: string): string {
  const dir = join(MIGRATIONS, id);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');
}

describe('definiciones de módulos', () => {
  it.each(STORE_MODULES)('%s: coincide con su migración', (id) => {
    const def = MODULES[id];
    expect(def.id).toBe(id);
    expect(def.table).toMatch(new RegExp(`^${id}_[a-z_]+$`));

    const sql = moduleSql(id);
    const table = new RegExp(`create table ${def.table} \\(([\\s\\S]*?)\\n\\);`).exec(sql);
    expect(table, `falta create table ${def.table}`).not.toBeNull();
    const body = table?.[1] ?? '';
    expect(body).toMatch(/^\s*product_id uuid primary key references products \(id\) on delete cascade/m);
    // Columnas añadidas por migraciones posteriores: alter table <tabla> add column <columna>.
    const added = [...sql.matchAll(new RegExp(`alter table ${def.table}\\s+add column (\\w+) `, 'g'))].map((m) => m[1]);
    for (const field of def.fields) {
      expect(field.key).toMatch(/^[a-z][a-zA-Z0-9]*$/);
      const column = fieldColumn(field.key);
      if (added.includes(column)) continue;
      expect(body, `falta la columna ${column}`).toMatch(new RegExp(`^\\s*${column} `, 'm'));
    }
  });

  it.each(STORE_MODULES)('%s: opciones, condiciones y valores por defecto válidos', (id) => {
    const def = MODULES[id];
    const keys = def.fields.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const field of def.fields) {
      if (field.type === 'select' || field.type === 'multiselect') {
        const values = field.options.map((o) => o.value);
        expect(new Set(values).size).toBe(values.length);
        if (field.type === 'select' && field.default) expect(values).toContain(field.default);
      }
      if (field.when) expect(keys).toContain(field.when.field);
    }
  });

  it('los filtros no repiten nombre ni chocan con los de la lista', () => {
    const params = MODULE_FILTERS.map((f) => f.param);
    expect(new Set(params).size).toBe(params.length);
    for (const reserved of ['buscar', 'pagina', 'por_pagina', 'orden', 'dir', 'estado', 'categoria']) {
      expect(params).not.toContain(reserved);
    }
  });
});

describe('moduleDataSchema', () => {
  const apparel = moduleDataSchema(APPAREL_MODULE);
  const tcg = moduleDataSchema(TCG_MODULE);

  it('rellena lo que falta con el valor vacío y los valores por defecto', () => {
    expect(apparel.parse({})).toEqual({
      garment: null,
      fit: null,
      pocket: false,
      material: null,
      weightGsm: null,
      printMethods: [],
      customizable: false,
      printAreas: [],
      sizeGuideId: null,
      care: null,
    });
    expect(tcg.parse({})).toMatchObject({ game: 'yugioh', kind: 'single' });
  });

  it('limpia textos vacíos, ordena las listas y pasa los códigos a mayúsculas', () => {
    const data = apparel.parse({ material: '  ', printMethods: ['vinyl', 'dtf', 'vinyl'] });
    expect(data['material']).toBeNull();
    expect(data['printMethods']).toEqual(['dtf', 'vinyl']);
    expect(tcg.parse({ printCode: ' lob-en001 ' })['printCode']).toBe('LOB-EN001');
  });

  it('vacía los campos que no aplican', () => {
    const notCustom = apparel.parse({ customizable: false, printAreas: ['front'] });
    expect(notCustom['printAreas']).toEqual([]);
    expect(apparel.parse({ customizable: true, printAreas: ['front'] })['printAreas']).toEqual(['front']);

    const sealed = tcg.parse({ kind: 'sealed', rarity: 'ultra', printCode: 'LOB-EN001' });
    expect(sealed['rarity']).toBeNull();
    expect(sealed['printCode']).toBeNull();
  });

  it('rechaza opciones, números y campos desconocidos', () => {
    expect(apparel.safeParse({ fit: 'xl' }).success).toBe(false);
    expect(apparel.safeParse({ weightGsm: 180.5 }).success).toBe(false);
    expect(apparel.safeParse({ weightGsm: 10 }).success).toBe(false);
    expect(apparel.safeParse({ sizeGuideId: 'no-uuid' }).success).toBe(false);
    expect(apparel.safeParse({ color: 'rojo' }).success).toBe(false);
  });

  it('en el producto, cada módulo es opcional y no se aceptan módulos desconocidos', () => {
    expect(productModulesSchema.parse(undefined)).toEqual({});
    expect(productModulesSchema.parse({ apparel: { fit: 'unisex' } }).apparel?.['fit']).toBe('unisex');
    expect(productModulesSchema.safeParse({ shoes: {} }).success).toBe(false);
  });
});

describe('filtros de módulo', () => {
  it('lee solo sus parámetros y valida los valores', () => {
    expect(moduleFiltersSchema.parse({ 'apparel.fit': 'women', page: '2', q: 'x' })).toEqual({
      'apparel.fit': 'women',
    });
    // Un campo oculto (hidden) no tiene filtro: el parámetro se ignora.
    expect(moduleFiltersSchema.parse({ 'apparel.customizable': 'true' })).toEqual({});
    expect(moduleFiltersSchema.safeParse({ 'apparel.fit': 'gigante' }).success).toBe(false);
  });

  it('traduce una clave foránea violada al campo del módulo', () => {
    expect(moduleFieldOfConstraint('apparel_products_size_guide_id_fkey')).toBe(
      'modules.apparel.sizeGuideId',
    );
    expect(moduleFieldOfConstraint('products_category_id_fkey')).toBeNull();
  });
});
