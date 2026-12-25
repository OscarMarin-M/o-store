import { z } from 'zod';
import { optionalText } from './customers';
import { listQuerySchema } from './lists';
import type { ActionOrigin } from './orders';

/*
 * Movimientos de stock. Cada cambio de stock queda anotado con su motivo; los
 * de ventas y pedidos los escribe la API sola, los manuales se registran en
 * Inventario.
 */

export const STOCK_REASONS = ['sale', 'cancel', 'order_edit', 'restock', 'count', 'loss', 'edit', 'purchase', 'return', 'exchange'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];

export const STOCK_REASON_LABELS: Record<StockReason, string> = {
  sale: 'Venta',
  cancel: 'Pedido cancelado',
  order_edit: 'Pedido editado',
  restock: 'Entrada',
  count: 'Conteo',
  loss: 'Merma',
  purchase: 'Compra',
  return: 'Devolución',
  exchange: 'Cambio',
  edit: 'Editado en el producto',
};

/** Los que se registran a mano en Inventario. */
export const MANUAL_STOCK_REASONS = ['restock', 'count', 'loss'] as const;
export type ManualStockReason = (typeof MANUAL_STOCK_REASONS)[number];

export const MANUAL_STOCK_REASON_INFO: Record<ManualStockReason, { label: string; hint: string; quantityLabel: string }> = {
  restock: { label: 'Entrada', hint: 'Llegó mercadería: suma al stock.', quantityLabel: 'Unidades que llegaron' },
  count: { label: 'Conteo', hint: 'Contaste lo que hay: el stock pasa a ser ese número.', quantityLabel: 'Unidades contadas' },
  loss: { label: 'Merma', hint: 'Fallada, perdida o regalada: resta del stock.', quantityLabel: 'Unidades que salen' },
};

export const stockMovementInputSchema = z.strictObject({
  productId: z.uuid({ error: 'Elige un producto' }),
  /** Obligatoria si el producto tiene variantes. */
  variantId: z.uuid().nullable().default(null),
  reason: z.enum(MANUAL_STOCK_REASONS, { error: 'Elige qué pasó' }),
  /** Entrada y merma: unidades que entran o salen (≥ 1). Conteo: el total contado (≥ 0). */
  quantity: z.number({ error: 'Escribe la cantidad' }).int('Debe ser un número entero').min(0, 'No puede ser negativo').max(100_000, 'Demasiado grande'),
  note: optionalText(300),
}).superRefine((m, ctx) => {
  if (m.reason !== 'count' && m.quantity === 0) {
    ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Al menos 1' });
  }
});
export type StockMovementInput = z.infer<typeof stockMovementInputSchema>;

export const STOCK_MOVEMENT_SORTS = ['createdAt'] as const;

export const stockMovementListQuerySchema = listQuerySchema(STOCK_MOVEMENT_SORTS, { sort: 'createdAt', dir: 'desc' }).extend({
  reason: z.enum(STOCK_REASONS).optional(),
  productId: z.uuid().optional(),
});
export type StockMovementListQuery = z.infer<typeof stockMovementListQuerySchema>;

export interface StockMovementDto {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  variantId: string | null;
  variantLabel: string | null;
  delta: number;
  stockAfter: number;
  reason: StockReason;
  orderId: string | null;
  orderNumber: number | null;
  /** Compra por lote que lo causó (motivo «Compra»). */
  purchaseId: string | null;
  purchaseNumber: number | null;
  note: string | null;
  createdByEmail: string | null;
  origin: ActionOrigin;
  createdAt: string;
}
