import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  MODULES,
  MODULE_FILTERS,
  STORE_MODULES,
  emptyModuleData,
  emptyValue,
  fieldColumn,
  fieldError,
  type ModuleData,
  type ModuleFilterValues,
  type ProductModules,
  type StoreModule,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type RawBuilder, type SqlBool } from 'kysely';

/*
 * Lectura, escritura y filtros de los datos de módulo, para cualquier módulo: todo
 * sale de su definición en contracts/modules. Las tablas de módulo no están en los
 * tipos de Kysely (solo existen en las tiendas que los activan), por eso aquí se
 * consultan sin tipar; los nombres de tabla y columna vienen de las definiciones,
 * nunca de la petición.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

/** Datos de cada módulo activo de un producto; sin fila, los valores vacíos. */
export async function loadModuleData(
  db: AnyDb,
  modules: readonly StoreModule[],
  productId: string,
): Promise<ProductModules> {
  const out: ProductModules = {};
  for (const id of modules) {
    const def = MODULES[id];
    const row: Record<string, unknown> | undefined = await db
      .selectFrom(def.table)
      .selectAll()
      .where('productId', '=', productId)
      .executeTakeFirst();
    const data = emptyModuleData(def);
    if (row) {
      // CamelCasePlugin devuelve weight_gsm como weightGsm: la clave del campo.
      for (const field of def.fields) {
        const value = row[field.key];
        if (value !== undefined && value !== null) data[field.key] = value as ModuleData[string];
      }
    }
    out[id] = data;
  }
  return out;
}

/** Para las rutas propias de un módulo (p. ej. guías de tallas): la tienda debe tenerlo activo. */
export function requireModule(modules: readonly StoreModule[], id: StoreModule): void {
  if (!modules.includes(id)) {
    throw new NotFoundException(`Esta tienda no usa el módulo ${MODULES[id].label}`);
  }
}

/** Rechaza datos de módulos que la tienda no tiene activos (antes de escribir nada). */
export function checkModules(modules: readonly StoreModule[], input: ProductModules): void {
  for (const id of Object.keys(input) as StoreModule[]) {
    if (input[id] && !modules.includes(id)) {
      throw new BadRequestException(
        fieldError(`modules.${id}`, `Esta tienda no usa el módulo ${MODULES[id].label}`),
      );
    }
  }
}

/** Crea o reemplaza la fila de cada módulo enviado; los no enviados quedan como estaban. */
export async function saveModuleData(
  db: AnyDb,
  productId: string,
  input: ProductModules,
): Promise<void> {
  for (const id of STORE_MODULES) {
    const data = input[id];
    if (!data) continue;
    const def = MODULES[id];
    const values = Object.fromEntries(
      def.fields.map((f) => [f.key, data[f.key] ?? emptyValue(f)]),
    );
    const updatedAt = new Date();
    await db
      .insertInto(def.table)
      .values({ productId, ...values, updatedAt })
      .onConflict((oc) => oc.column('productId').doUpdateSet({ ...values, updatedAt }))
      .execute();
  }
}

/**
 * Condiciones SQL de los filtros de módulo para una consulta de productos (`productRef`
 * es la columna id del producto, p. ej. 'p.id'). Filtros de módulos inactivos se ignoran.
 */
export function moduleFilterConditions(
  schema: string,
  modules: readonly StoreModule[],
  filters: ModuleFilterValues,
  productRef: string,
): RawBuilder<SqlBool>[] {
  return MODULE_FILTERS.filter(
    (f) => filters[f.key] !== undefined && modules.includes(f.module),
  ).map((f) => {
    const table = sql.table(`${schema}.${MODULES[f.module].table}`);
    const column = sql.ref(`m.${fieldColumn(f.field.key)}`);
    const product = sql.ref(productRef);
    const raw = filters[f.key];
    const value = f.field.type === 'boolean' ? raw === 'true' : raw;

    if (f.field.type === 'multiselect') {
      return sql<SqlBool>`exists (select 1 from ${table} m where m.product_id = ${product} and ${value} = any(${column}))`;
    }
    // Un producto sin fila del módulo tiene los valores vacíos (p. ej. customizable =
    // false): si se filtra por ese valor, también cuenta.
    if (value === emptyValue(f.field)) {
      return sql<SqlBool>`not exists (select 1 from ${table} m where m.product_id = ${product} and ${column} is distinct from ${value})`;
    }
    return sql<SqlBool>`exists (select 1 from ${table} m where m.product_id = ${product} and ${column} = ${value})`;
  });
}

/**
 * Campo de módulo detrás de una clave foránea violada, con el nombre que le da
 * Postgres (<tabla>_<columna>_fkey): 'apparel_products_size_guide_id_fkey' →
 * 'modules.apparel.sizeGuideId'.
 */
export function moduleFieldOfConstraint(constraint: string): string | null {
  for (const id of STORE_MODULES) {
    const def = MODULES[id];
    for (const field of def.fields) {
      if (constraint === `${def.table}_${fieldColumn(field.key)}_fkey`) {
        return `modules.${id}.${field.key}`;
      }
    }
  }
  return null;
}
