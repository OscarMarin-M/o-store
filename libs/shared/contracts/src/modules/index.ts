import { z } from 'zod';
import { APPAREL_MODULE } from './apparel';
import {
  isFilterable,
  moduleDataSchema,
  type FilterableField,
  type ModuleData,
  type ModuleDefinition,
} from './fields';
import { TCG_MODULE } from './tcg';

/** Debe coincidir con las carpetas de db/migrations/tenant/modules. */
export const STORE_MODULES = ['tcg', 'apparel'] as const;
export type StoreModule = (typeof STORE_MODULES)[number];

export const MODULES: Record<StoreModule, ModuleDefinition> = {
  tcg: TCG_MODULE,
  apparel: APPAREL_MODULE,
};

export function isStoreModule(value: string): value is StoreModule {
  return (STORE_MODULES as readonly string[]).includes(value);
}

/** Definiciones de los módulos activos de una tienda, en el orden de STORE_MODULES. */
export function activeModules(modules: readonly string[]): ModuleDefinition[] {
  return STORE_MODULES.filter((m) => modules.includes(m)).map((m) => MODULES[m]);
}

/** Datos de módulos de un producto: solo los de los módulos activos de su tienda. */
export type ProductModules = Partial<Record<StoreModule, ModuleData>>;

/**
 * En el producto: un objeto por módulo. Un módulo que no se envía se deja como
 * estaba (la API rechaza los de módulos que la tienda no tiene activos).
 */
export const productModulesSchema = z
  .strictObject(
    Object.fromEntries(STORE_MODULES.map((m) => [m, moduleDataSchema(MODULES[m]).optional()])),
  )
  .default({}) as unknown as z.ZodType<ProductModules, ProductModules | undefined>;

// ---- Filtros de la lista de productos ----

export interface ModuleFilter {
  module: StoreModule;
  field: FilterableField;
  /** Parámetro en la URL del admin, en español: corte, tecnica… */
  param: string;
  /** Parámetro en la API: <módulo>.<campo>, p. ej. apparel.fit. */
  key: string;
}

export const MODULE_FILTERS: readonly ModuleFilter[] = STORE_MODULES.flatMap((module) =>
  MODULES[module].fields.filter(isFilterable).map((field) => ({
    module,
    field,
    param: field.filter,
    key: `${module}.${field.key}`,
  })),
);

/** Valores de filtro por clave de API ('apparel.fit' → 'unisex'). Booleanos como 'true' / 'false'. */
export type ModuleFilterValues = Record<string, string>;

/** Lee los filtros de módulo de la consulta de la lista; ignora el resto de parámetros. */
export const moduleFiltersSchema = z
  .object(
    Object.fromEntries(
      MODULE_FILTERS.map((f) => [
        f.key,
        (f.field.type === 'boolean'
          ? z.enum(['true', 'false'])
          : z.enum(f.field.options.map((o) => o.value) as [string, ...string[]], {
              error: 'Elige una de las opciones',
            })
        ).optional(),
      ]),
    ),
  )
  .transform(
    (raw) =>
      Object.fromEntries(
        Object.entries(raw).filter(([, value]) => value !== undefined),
      ) as ModuleFilterValues,
  );

export * from './fields';
export * from './apparel';
export * from './tcg';
