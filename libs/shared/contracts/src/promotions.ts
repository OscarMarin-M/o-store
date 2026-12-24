import { z } from 'zod';
import { MAX_UNITS_PER_PRODUCT } from './order-limits';

/*
 * Promociones que se descuentan solas en el carrito. Una promoción es un precio por un
 * conjunto: un grupo («2 poleras por Bs 180», mezclando diseños y tallas) o varios
 * («polera + sudadera por Bs 250»). El cálculo lo hace solo la API: el carrito, Vender y el
 * pedido manual le preguntan (`PromotionQuoteDto`), así nunca dan números distintos.
 */

export const PROMOTION_MAX_GROUPS = 4;
export const PROMOTIONS_MAX = 50;

const idList = (max: number) => z.array(z.uuid()).max(max, `Máximo ${max}`).transform((ids) => [...new Set(ids)]);
const day = z.iso.date({ error: 'Elige la fecha' }).nullable().default(null);

export const promotionGroupInputSchema = z.strictObject({
  quantity: z.number({ error: 'Escribe cuántas' }).int('Debe ser un número entero').min(1, 'Al menos 1').max(50, 'Máximo 50'),
  /** 'all' = cualquier producto de la tienda. */
  scope: z.enum(['all', 'selected']),
  productIds: idList(200).default([]),
  /** Incluyen sus subcategorías. */
  categoryIds: idList(50).default([]),
});
export type PromotionGroupInput = z.infer<typeof promotionGroupInputSchema>;

const groups = z.array(promotionGroupInputSchema).min(1).max(PROMOTION_MAX_GROUPS, `Máximo ${PROMOTION_MAX_GROUPS} piezas`);
const price = z
  .number({ error: 'Escribe el precio' })
  .positive('Escribe el precio')
  .max(9_999_999)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Máximo dos decimales');

export const promotionInputSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Escribe el nombre').max(80, 'Máximo 80 letras'),
    price,
    groups,
    startsOn: day,
    endsOn: day,
    active: z.boolean().default(true),
  })
  .superRefine((p, ctx) => {
    if (p.groups.reduce((n, g) => n + g.quantity, 0) < 2) {
      ctx.addIssue({ code: 'custom', path: ['groups', 0, 'quantity'], message: 'Una promoción lleva al menos 2 productos' });
    }
    p.groups.forEach((g, i) => {
      if (g.scope !== 'selected') return;
      if (!g.productIds.length && !g.categoryIds.length) {
        ctx.addIssue({ code: 'custom', path: ['groups', i, 'productIds'], message: 'Elige al menos una categoría o un producto' });
      } else if (!g.categoryIds.length && g.productIds.length * MAX_UNITS_PER_PRODUCT < g.quantity) {
        ctx.addIssue({
          code: 'custom',
          path: ['groups', i, 'quantity'],
          message: `En la tienda se venden máximo ${MAX_UNITS_PER_PRODUCT} unidades de un producto por pedido. Baja la cantidad o añade más productos`,
        });
      }
    });
    if (p.startsOn && p.endsOn && p.endsOn < p.startsOn) {
      ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'Termina antes de empezar' });
    }
  });
export type PromotionInput = z.infer<typeof promotionInputSchema>;

export const promotionActiveSchema = z.strictObject({ active: z.boolean() });

/** Cuánto cuesta hoy, suelto, lo que entra en una promoción (para el resumen del formulario). */
export const promotionPreviewSchema = z.strictObject({ groups });
export type PromotionPreviewInput = z.infer<typeof promotionPreviewSchema>;

export interface PromotionRegularPriceDto {
  /** Lo más barato y lo más caro que se puede armar con productos publicados; null si no hay. */
  from: number | null;
  to: number | null;
  /** Productos publicados que entran en cada grupo. */
  products: number[];
}

export const PROMOTION_STATUSES = ['active', 'scheduled', 'paused', 'ended'] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

/** Estado en un día dado (YYYY-MM-DD, La Paz). Las fechas mandan sobre la pausa solo al terminar. */
export function promotionStatus(p: { active: boolean; startsOn: string | null; endsOn: string | null }, today: string): PromotionStatus {
  if (p.endsOn && p.endsOn < today) return 'ended';
  if (!p.active) return 'paused';
  return p.startsOn && p.startsOn > today ? 'scheduled' : 'active';
}

export interface PromotionTargetDto {
  id: string;
  name: string;
}

export interface PromotionDto {
  id: string;
  name: string;
  price: number;
  groups: { quantity: number; scope: 'all' | 'selected'; products: PromotionTargetDto[]; categories: PromotionTargetDto[] }[];
  startsOn: string | null;
  endsOn: string | null;
  active: boolean;
  status: PromotionStatus;
  regular: PromotionRegularPriceDto;
  /** Pedidos (no cancelados) que la usaron y lo que descontó en total. */
  uses: { orders: number; saving: number };
}

export const promotionQuoteSchema = z.strictObject({
  items: z
    .array(z.strictObject({ productId: z.uuid(), variantId: z.uuid().nullable().default(null), quantity: z.number().int().min(1).max(999) }))
    .max(100),
});
export type PromotionQuoteInput = z.infer<typeof promotionQuoteSchema>;

/** Una promoción aplicada a un pedido; `saving` suma todas las veces. */
export interface AppliedPromotionDto {
  id: string;
  name: string;
  times: number;
  saving: number;
}

export interface PromotionQuoteDto {
  applied: AppliedPromotionDto[];
  /** Suma de lo que descuentan, en BOB. */
  discount: number;
  /** Lo que falta para la siguiente: «Agrega 1 más: 2 poleras por Bs 180»; null si nada queda cerca. */
  hint: string | null;
}
