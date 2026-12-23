import { z } from 'zod';
import { MODULES, MODULE_FILTERS, STORE_MODULES, type ModuleFilterValues, type ProductModules } from './definitions';
import {
  emptyValue,
  fieldApplies,
  type ModuleData,
  type ModuleDefinition,
  type ModuleField,
  type ModuleFieldValue,
  type MultiSelectField,
  type SelectField,
} from './fields';

/** Validación de los datos de módulo (API y admin). Las tiendas no la usan: ver ./definitions. */

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

function choiceOf(field: SelectField | MultiSelectField) {
  const values = field.options.map((o) => o.value) as [string, ...string[]];
  return z.enum(values, { error: 'Elige una de las opciones' });
}

function fieldSchema(field: ModuleField): z.ZodType<ModuleFieldValue | undefined> {
  switch (field.type) {
    case 'text':
    case 'longtext': {
      const text = z.string().trim().max(field.max, `Hasta ${field.max} caracteres`);
      return z.preprocess(blankToUndefined, (field.code ? text.toUpperCase() : text).nullish());
    }
    case 'number': {
      let n = z
        .number({ error: 'Escribe un número' })
        .min(field.min, `Mínimo ${field.min}`)
        .max(field.max, `Máximo ${field.max}`);
      n = field.decimals === 0 ? n.int('Debe ser un número entero') : n.multipleOf(10 ** -field.decimals, `Máximo ${field.decimals} decimales`);
      return n.nullish();
    }
    case 'select':
      return z.preprocess(blankToUndefined, choiceOf(field).nullish());
    case 'multiselect':
      return z.array(choiceOf(field)).max(field.options.length).nullish();
    case 'boolean':
      return z.boolean().nullish();
    case 'reference':
      return z.preprocess(blankToUndefined, z.uuid('Elige una de las opciones').nullish());
  }
}

/**
 * Esquema de los datos de un módulo. Lo que falta toma su valor vacío, los campos
 * que no aplican (when) se vacían y las listas quedan sin repetidos y en el orden
 * de las opciones, así lo guardado siempre tiene la misma forma.
 */
export function moduleDataSchema(def: ModuleDefinition): z.ZodType<ModuleData, unknown> {
  const shape = Object.fromEntries(def.fields.map((f) => [f.key, fieldSchema(f)]));
  return z.strictObject(shape).transform((raw) => {
    const data: ModuleData = {};
    for (const field of def.fields) {
      const value = (raw as Record<string, ModuleFieldValue | undefined>)[field.key];
      if (value === undefined || value === null) {
        data[field.key] = emptyValue(field);
      } else if (field.type === 'multiselect') {
        const chosen = new Set(value as string[]);
        data[field.key] = field.options.map((o) => o.value).filter((v) => chosen.has(v));
      } else {
        data[field.key] = value;
      }
    }
    for (const field of def.fields) {
      if (!fieldApplies(field, data)) data[field.key] = emptyValue(field);
    }
    return data;
  });
}

/**
 * En el producto: un objeto por módulo. Un módulo que no se envía se deja como
 * estaba (la API rechaza los de módulos que la tienda no tiene activos).
 */
export const productModulesSchema = z
  .strictObject(
    Object.fromEntries(STORE_MODULES.map((m) => [m, moduleDataSchema(MODULES[m]).optional()])),
  )
  .default({}) as unknown as z.ZodType<ProductModules, ProductModules | undefined>;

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
