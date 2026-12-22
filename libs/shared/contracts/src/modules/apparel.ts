import { z } from 'zod';
import { CUSTOMER_DESIGNS_ENABLED } from '../designs';
import type { ModuleDefinition } from './fields';

/** Ropa personalizada: poleras, sudaderas y otras prendas (tienda de poleras y cualquier otra de ropa). */
export const APPAREL_MODULE = {
  id: 'apparel',
  label: 'Ropa personalizada',
  description: 'Poleras, sudaderas y otras prendas: tipo de prenda, corte, tela, estampado y guías de tallas.',
  table: 'apparel_products',
  form: {
    heading: 'Prenda',
    icon: 'apparel',
    description: 'Lo que ayuda a elegir talla y diseño. La categoría queda libre para la temática o colección.',
  },
  fields: [
    {
      key: 'garment',
      label: 'Tipo de prenda',
      filterLabel: 'Prenda',
      type: 'select',
      span: 'half',
      filter: 'prenda',
      options: [
        { value: 'tshirt', label: 'Polera' },
        { value: 'long_sleeve', label: 'Polera manga larga' },
        { value: 'tank_top', label: 'Polera sin mangas' },
        { value: 'polo', label: 'Polo' },
        { value: 'hoodie', label: 'Sudadera con capucha' },
        { value: 'sweatshirt', label: 'Sudadera sin capucha' },
        { value: 'other', label: 'Otra prenda' },
      ],
    },
    {
      key: 'fit',
      label: 'Corte',
      type: 'select',
      span: 'half',
      filter: 'corte',
      options: [
        { value: 'unisex', label: 'Unisex' },
        { value: 'men', label: 'Hombre' },
        { value: 'women', label: 'Mujer' },
        { value: 'kids', label: 'Niños' },
        { value: 'oversize', label: 'Oversize' },
      ],
    },
    {
      key: 'pocket',
      label: 'Bolsillo canguro',
      type: 'boolean',
      default: false,
      when: { field: 'garment', in: ['hoodie', 'sweatshirt'] },
      description: 'Bolsillo delantero. Cuenta para el precio de la prenda lisa en Compras por lote.',
    },
    {
      key: 'material',
      label: 'Tela',
      type: 'text',
      max: 120,
      span: 'two-thirds',
      hint: 'Ej.: Algodón peinado 100 % o French terry 80/20',
    },
    {
      key: 'weightGsm',
      label: 'Gramaje',
      type: 'number',
      min: 50,
      max: 1000,
      decimals: 0,
      unit: 'g/m²',
      span: 'third',
      hint: 'Grosor de la tela. Ej.: 180 en polera, 320 en sudadera',
    },
    {
      key: 'printMethods',
      label: 'Técnicas de estampado',
      filterLabel: 'Técnica',
      type: 'multiselect',
      filter: 'tecnica',
      hint: 'Las que usas en esta prenda.',
      options: [
        { value: 'dtf', label: 'DTF' },
        { value: 'sublimation', label: 'Sublimación' },
        { value: 'vinyl', label: 'Vinilo textil' },
        { value: 'screen', label: 'Serigrafía' },
        { value: 'embroidery', label: 'Bordado' },
      ],
    },
    {
      key: 'customizable',
      label: 'Personalizable',
      hidden: !CUSTOMER_DESIGNS_ENABLED,
      type: 'boolean',
      default: false,
      filter: 'personalizable',
      description: 'El cliente puede subir su propio diseño al comprar.',
    },
    {
      key: 'printAreas',
      label: 'Zonas para el diseño del cliente',
      type: 'multiselect',
      hidden: !CUSTOMER_DESIGNS_ENABLED,
      when: { field: 'customizable', in: [true] },
      options: [
        { value: 'front', label: 'Frente' },
        { value: 'back', label: 'Espalda' },
        { value: 'left_sleeve', label: 'Manga izquierda' },
        { value: 'right_sleeve', label: 'Manga derecha' },
        { value: 'hood', label: 'Capucha' },
      ],
    },
    {
      key: 'sizeGuideId',
      label: 'Guía de tallas',
      type: 'reference',
      source: 'apparel.sizeGuides',
      emptyLabel: 'Sin guía de tallas',
      span: 'half',
      hint: 'Las medidas que verá el cliente junto a las tallas.',
    },
    {
      key: 'care',
      label: 'Cuidados',
      type: 'longtext',
      max: 500,
      hint: 'Ej.: Lavar al revés con agua fría; no planchar sobre el estampado.',
    },
  ],
  optionPresets: [
    { name: 'Talla', values: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] },
    { name: 'Color', values: ['Negro', 'Blanco', 'Gris jaspe', 'Azul marino', 'Rojo', 'Beige'] },
  ],
} as const satisfies ModuleDefinition;

// ---- Guías de tallas ----

export const SIZE_GUIDE_MAX_MEASURES = 8;
export const SIZE_GUIDE_MAX_ROWS = 20;

const measureValue = z
  .number({ error: 'Escribe un número' })
  .min(0, 'No puede ser negativo')
  .max(999, 'Máximo 999')
  .multipleOf(0.1, 'Máximo un decimal');

/** Una tabla de medidas en centímetros: una fila por talla, una columna por medida. */
export const sizeGuideInputSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Escribe el nombre').max(80),
    measures: z
      .array(z.string().trim().min(1, 'Escribe el nombre de la medida').max(30))
      .min(1, 'Añade al menos una medida')
      .max(SIZE_GUIDE_MAX_MEASURES, `Máximo ${SIZE_GUIDE_MAX_MEASURES} medidas`),
    rows: z
      .array(
        z.strictObject({
          size: z.string().trim().min(1, 'Escribe la talla').max(20),
          /** En el orden de measures; null = sin dato. */
          values: z.array(measureValue.nullable()),
        }),
      )
      .min(1, 'Añade al menos una talla')
      .max(SIZE_GUIDE_MAX_ROWS, `Máximo ${SIZE_GUIDE_MAX_ROWS} tallas`),
    /** Cómo tomar las medidas. */
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .superRefine((g, ctx) => {
    const measures = g.measures.map((m) => m.toLowerCase());
    measures.forEach((m, i) => {
      if (measures.indexOf(m) !== i) {
        ctx.addIssue({ code: 'custom', path: ['measures', i], message: 'Esta medida está repetida' });
      }
    });
    const sizes = g.rows.map((r) => r.size.toLowerCase());
    g.rows.forEach((row, i) => {
      if (sizes.indexOf(sizes[i]) !== i) {
        ctx.addIssue({ code: 'custom', path: ['rows', i, 'size'], message: 'Esta talla está repetida' });
      }
      if (row.values.length !== g.measures.length) {
        ctx.addIssue({ code: 'custom', path: ['rows', i], message: 'Cada talla necesita un valor por medida' });
      }
    });
  });
export type SizeGuideInput = z.infer<typeof sizeGuideInputSchema>;

export interface SizeGuideRow {
  size: string;
  values: (number | null)[];
}

export interface SizeGuideDto {
  id: string;
  name: string;
  measures: string[];
  rows: SizeGuideRow[];
  note: string | null;
  /** Productos no archivados que la usan. */
  productCount: number;
  updatedAt: string;
}
