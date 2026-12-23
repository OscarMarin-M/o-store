/**
 * Campos propios de un módulo (ropa, cartas…). Cada módulo los declara una vez y
 * de esa lista salen la validación (API y admin), el formulario del producto, los
 * filtros de la lista y la lectura y escritura en su tabla. Un módulo nuevo no
 * necesita código propio en el admin ni en la API: solo su definición y su migración.
 * Sin zod: lo importan las tiendas; la validación está en ./schemas.
 */

export interface ModuleFieldOption {
  value: string;
  label: string;
}

interface FieldBase {
  /**
   * Clave en camelCase (DTO y formulario). La columna en la tabla del módulo es la
   * misma en snake_case: weightGsm → weight_gsm.
   */
  key: string;
  label: string;
  /** Ayuda bajo el campo, con un ejemplo cuando no es obvio. */
  hint?: string;
  /** Ancho en la cuadrícula de 6 columnas del formulario. */
  span?: 'full' | 'two-thirds' | 'half' | 'third';
  /**
   * Solo aplica si otro campo del módulo tiene uno de estos valores; si no, se
   * guarda vacío y el formulario lo oculta. Ej.: la rareza solo en cartas sueltas.
   */
  when?: { field: string; in: readonly (string | boolean)[] };
  /** Nombre corto en el filtro de la lista si `label` es largo: Técnica en vez de Técnicas de estampado. */
  filterLabel?: string;
  /**
   * Oculto por ahora: no sale en el formulario, ni en los filtros del admin ni de
   * la tienda. Lo guardado se conserva; quitar la marca lo vuelve a mostrar.
   */
  hidden?: boolean;
}

export interface TextField extends FieldBase {
  type: 'text' | 'longtext';
  max: number;
  /** Códigos (LOB-EN001): letra monoespaciada y en mayúsculas. */
  code?: boolean;
}

export interface NumberField extends FieldBase {
  type: 'number';
  min: number;
  max: number;
  decimals: 0 | 1 | 2;
  /** Se muestra detrás del número: g/m², cm. */
  unit?: string;
}

/** Los campos filtrables llevan `filter`: el nombre del filtro en la URL del admin, en español. */
export interface SelectField extends FieldBase {
  type: 'select';
  options: readonly ModuleFieldOption[];
  /** Valor si no se elige ninguno; sin default, el campo puede quedar vacío. */
  default?: string;
  filter?: string;
}

export interface MultiSelectField extends FieldBase {
  type: 'multiselect';
  options: readonly ModuleFieldOption[];
  filter?: string;
}

export interface BooleanField extends FieldBase {
  type: 'boolean';
  /** Explicación junto a la casilla. */
  description: string;
  default: boolean;
  filter?: string;
}

/** Elige un elemento de otra lista de la tienda (p. ej. una guía de tallas). */
export interface ReferenceField extends FieldBase {
  type: 'reference';
  /** Lista de la que salen las opciones: '<módulo>.<lista>'. */
  source: string;
  /** Texto de la opción vacía. */
  emptyLabel: string;
}

export type ModuleField =
  | TextField
  | NumberField
  | SelectField
  | MultiSelectField
  | BooleanField
  | ReferenceField;

export type ModuleFieldValue = string | number | boolean | string[] | null;
/** Datos de un módulo para un producto: clave del campo → valor. */
export type ModuleData = Record<string, ModuleFieldValue>;

export interface ModuleOptionPreset {
  /** Nombre de la opción de variante: Talla, Condición… */
  name: string;
  /** Valores habituales que el formulario ofrece con un clic. */
  values: readonly string[];
}

export interface ModuleDefinition {
  id: string;
  /** Nombre para quien administra la plataforma. */
  label: string;
  description: string;
  /** Tabla 1:1 con products que crea la migración del módulo (product_id como clave). */
  table: string;
  /** Sección del formulario de producto. */
  form: { heading: string; description: string; icon: string };
  fields: readonly ModuleField[];
  /** Opciones de variantes que se proponen al crear un producto. */
  optionPresets: readonly ModuleOptionPreset[];
}

/** weightGsm → weight_gsm. */
export function fieldColumn(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export type FilterableField = SelectField | MultiSelectField | BooleanField;

export function isFilterable(field: ModuleField): field is FilterableField & { filter: string } {
  return (
    (field.type === 'select' || field.type === 'multiselect' || field.type === 'boolean') &&
    !!field.filter &&
    !field.hidden
  );
}

/** Opciones de un filtro: las del campo o, en un sí/no, Sí y No. */
export function filterOptions(field: FilterableField): readonly ModuleFieldOption[] {
  return field.type === 'boolean'
    ? [
        { value: 'true', label: 'Sí' },
        { value: 'false', label: 'No' },
      ]
    : field.options;
}

/** Valor vacío de un campo: lo que queda cuando no se rellena o no aplica. */
export function emptyValue(field: ModuleField): ModuleFieldValue {
  switch (field.type) {
    case 'multiselect':
      return [];
    case 'boolean':
      return field.default;
    case 'select':
      return field.default ?? null;
    default:
      return null;
  }
}

/** ¿El campo aplica con estos datos? (ver FieldBase.when). */
export function fieldApplies(field: ModuleField, data: ModuleData): boolean {
  return !field.when || field.when.in.includes(data[field.when.field] as string | boolean);
}

/** Datos de un producto sin nada rellenado: todos los campos con su valor vacío. */
export function emptyModuleData(def: ModuleDefinition): ModuleData {
  return Object.fromEntries(def.fields.map((f) => [f.key, emptyValue(f)]));
}

/** Texto de un valor para mostrarlo: la etiqueta de la opción o el propio valor. */
export function optionLabel(field: ModuleField, value: string): string {
  if (field.type === 'select' || field.type === 'multiselect') {
    return field.options.find((o) => o.value === value)?.label ?? value;
  }
  return value;
}
