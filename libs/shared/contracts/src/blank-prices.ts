import { z } from 'zod';

/*
 * Prendas lisas (módulo apparel, decisiones de Oscar 2026-12-22): el proveedor cobra
 * distinto por tipo de prenda, bolsillo y talla, y más barato por docena (sudadera M a
 * Bs 20 la unidad o Bs 210 la docena). Compras por lote pide esos precios en el mismo
 * formulario, los recuerda para la próxima compra y calcula el costo de compra de cada
 * talla: las docenas completas a precio docena y lo que sobra a precio unidad.
 */

const money = z
  .number({ error: 'Escribe un importe, por ejemplo 210 o 17,50' })
  .min(0, 'No puede ser negativo')
  .max(999_999.99)
  .multipleOf(0.01, 'Máximo dos decimales');

/** El bolsillo solo cuenta en sudaderas. */
export function blankHasPocket(garment: string | null, pocket: boolean | null | undefined): boolean {
  return (garment === 'hoodie' || garment === 'sweatshirt') && pocket === true;
}

/** Clave de una fila: prenda, bolsillo y talla (sin distinguir mayúsculas). */
export function blankPriceKey(garment: string, pocket: boolean, size: string): string {
  return `${garment}|${blankHasPocket(garment, pocket) ? 1 : 0}|${size.trim().toUpperCase()}`;
}

/**
 * «Talla» de los precios de docena surtida: el proveedor cobra la docena mezclando tallas
 * (60 sudaderas = 5 docenas, sean S, M o L). Se guarda como una fila más de la tabla.
 */
export const BLANK_MIXED_SIZE = '*';

/** Orden habitual de tallas; las que no están van al final, por nombre. */
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL'];
const sizeRank = (s: string) => {
  const i = SIZE_ORDER.indexOf(s.toUpperCase());
  return i === -1 ? SIZE_ORDER.length : i;
};
export function compareSizes(a: string, b: string): number {
  return sizeRank(a) - sizeRank(b) || a.localeCompare(b);
}

export interface BlankLotCost {
  /** Docenas completas cobradas a precio docena. */
  dozens: number;
  /** Unidades sueltas cobradas a precio unidad. */
  loose: number;
  /** Costo de todas las prendas lisas de esa talla, en centavos. */
  cents: number;
}

/**
 * Costo de `quantity` prendas lisas de una talla: cada docena completa a precio docena y
 * lo que sobra a precio unidad. Sin precio docena, todo va por unidad; sin precio unidad,
 * las sueltas cuestan la doceava parte de la docena. null si no hay ningún precio.
 */
export function blankLotCost(quantity: number, unitPrice: number | null, dozenPrice: number | null): BlankLotCost | null {
  if (unitPrice === null && dozenPrice === null) return null;
  const q = Math.max(0, Math.floor(quantity));
  const dozens = dozenPrice !== null ? Math.floor(q / 12) : 0;
  const loose = q - dozens * 12;
  const dozenCents = dozenPrice !== null ? Math.round(dozenPrice * 100) : 0;
  const unitCents = unitPrice !== null ? Math.round(unitPrice * 100) : dozenCents / 12;
  return { dozens, loose, cents: Math.round(dozens * dozenCents + loose * unitCents) };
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
  /** Sin precio unidad ni docena, la fila se borra. */
  unitPrice: money.nullable().default(null),
  dozenPrice: money.nullable().default(null),
});
export type BlankPriceRowInput = z.infer<typeof blankPriceRowSchema>;

/** Precios que se guardan o actualizan (el resto de la tabla no cambia). */
export const blankPricesInputSchema = z
  .strictObject({ rows: z.array(blankPriceRowSchema).min(1).max(300, 'Máximo 300 filas') })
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
  /** Bs por una prenda suelta. */
  unitPrice: number | null;
  /** Bs por 12 de la misma talla. */
  dozenPrice: number | null;
}

/** Productos o variantes de un lote para los que se busca su prenda lisa. */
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
  /** Las demás opciones de la variante (el color): «Negro»; null si no tiene. */
  label: string | null;
  /** Precios guardados para esa prenda y talla. */
  unitPrice: number | null;
  dozenPrice: number | null;
}
