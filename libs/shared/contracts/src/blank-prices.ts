import { z } from 'zod';

/*
 * Prendas lisas (módulo apparel, decisión de Oscar 2026-12-22): el proveedor cobra
 * distinto por tipo de prenda, bolsillo y talla (sudadera M a Bs 210 la docena, L a
 * 220…). La tienda guarda esa tabla y Compras por lote propone con ella el costo de
 * compra de cada línea (producto o variante), según su prenda, bolsillo y talla.
 */

const money = z
  .number({ error: 'Escribe un importe, por ejemplo 210 o 17,50' })
  .min(0, 'No puede ser negativo')
  .max(999_999.99)
  .multipleOf(0.01, 'Máximo dos decimales');

/** Cómo vende el proveedor: por unidad, media docena o docena (se puede escribir otro número). */
export const BLANK_PACK_SIZES = [
  { value: 1, label: 'Unidad' },
  { value: 6, label: 'Media docena' },
  { value: 12, label: 'Docena' },
] as const;

/** El bolsillo solo cuenta en sudaderas. */
export function blankHasPocket(garment: string | null, pocket: boolean | null | undefined): boolean {
  return (garment === 'hoodie' || garment === 'sweatshirt') && pocket === true;
}

/** Costo por unidad en Bs (redondeado al centavo): Bs 220 la docena = 18,33. */
export function blankUnitCost(packPrice: number, packSize: number): number {
  return Math.round((packPrice * 100) / packSize) / 100;
}

/** Clave de una fila: prenda, bolsillo y talla (sin distinguir mayúsculas). */
export function blankPriceKey(garment: string, pocket: boolean, size: string): string {
  return `${garment}|${blankHasPocket(garment, pocket) ? 1 : 0}|${size.trim().toUpperCase()}`;
}

export const blankPriceRowSchema = z.strictObject({
  garment: z.string().trim().min(1, 'Elige la prenda').max(40),
  pocket: z.boolean().default(false),
  size: z
    .string()
    .trim()
    .min(1, 'Escribe la talla. Ej.: M')
    .max(20, 'Máximo 20 caracteres')
    .transform((s) => s.toUpperCase()),
  packPrice: money,
  packSize: z.number({ error: 'Escribe cuántas unidades trae' }).int('Debe ser un número entero').min(1, 'Al menos 1').max(1000),
});
export type BlankPriceRowInput = z.infer<typeof blankPriceRowSchema>;

/** La tabla completa: guardar reemplaza la anterior. */
export const blankPricesInputSchema = z
  .strictObject({ rows: z.array(blankPriceRowSchema).max(300, 'Máximo 300 filas') })
  .superRefine((input, ctx) => {
    const seen = new Set<string>();
    input.rows.forEach((row, i) => {
      const key = blankPriceKey(row.garment, row.pocket, row.size);
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['rows', i, 'size'], message: 'Ya hay un precio para esta prenda y talla' });
      seen.add(key);
    });
  });
export type BlankPricesInput = z.infer<typeof blankPricesInputSchema>;

export interface BlankPriceDto {
  garment: string;
  pocket: boolean;
  size: string;
  packPrice: number;
  packSize: number;
  /** Costo por unidad en Bs. */
  unitCost: number;
}

/** Productos o variantes de un lote para los que se busca su precio de prenda lisa. */
export const blankPriceMatchSchema = z.strictObject({
  items: z
    .array(z.strictObject({ productId: z.uuid(), variantId: z.uuid().nullable().default(null) }))
    .min(1)
    .max(200),
});
export type BlankPriceMatchInput = z.infer<typeof blankPriceMatchSchema>;

export interface BlankPriceMatchDto {
  productId: string;
  variantId: string | null;
  /** Prenda del producto (campo `garment` del módulo); null si no la tiene. */
  garment: string | null;
  pocket: boolean;
  /** Talla de la variante (su opción «Talla»); null si no tiene. */
  size: string | null;
  /** Costo por unidad de la tabla; null si no hay fila para esa prenda y talla. */
  unitCost: number | null;
}
