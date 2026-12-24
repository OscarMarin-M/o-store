import type { ActionOrigin, StockReason } from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

/** Un cambio de stock ya aplicado: cuánto cambió y cómo quedó. */
export interface StockChange {
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  delta: number;
  stockAfter: number;
}

export interface StockContext {
  reason: StockReason;
  orderId?: string | null;
  note?: string | null;
  actor?: AuthUser | null;
  /** Por dónde se hizo (bitácora). */
  origin: ActionOrigin;
  /** Compra que lo causó (motivo 'purchase'). */
  purchaseId?: string | null;
  /** Cambio o devolución que lo causó (motivos 'return', 'exchange' y la merma de lo que volvió dañado). */
  returnId?: string | null;
}

/**
 * Anota los cambios en `stock_movements`. Se llama dentro de la misma
 * transacción que cambió el stock: si algo falla, no queda ni el cambio ni su
 * registro. Los cambios de 0 no se anotan.
 */
export async function recordStock(db: Db, changes: StockChange[], ctx: StockContext): Promise<string[]> {
  const rows = changes
    .filter((c) => c.delta !== 0)
    .map((c) => ({
      productId: c.productId,
      variantId: c.variantId,
      variantLabel: c.variantLabel,
      delta: c.delta,
      stockAfter: c.stockAfter,
      reason: ctx.reason,
      orderId: ctx.orderId ?? null,
      note: ctx.note ?? null,
      createdBy: ctx.actor?.id ?? null,
      createdByEmail: ctx.actor?.email ?? null,
      origin: ctx.origin,
      purchaseId: ctx.purchaseId ?? null,
      returnId: ctx.returnId ?? null,
      // Hora real de cada fila (no la del inicio de la transacción): ordena bien
      // una devolución y una nueva toma hechas en la misma edición.
      createdAt: sql<Date>`clock_timestamp()`,
    }));
  if (!rows.length) return [];
  const inserted = await db.insertInto('stockMovements').values(rows).returning('id').execute();
  return inserted.map((r) => r.id);
}
