import { ConflictException } from '@nestjs/common';
import { fieldError, type DesignFile } from '@o-stores/contracts';
import type { QueryCreator } from 'kysely';
import type { TenantDB } from '../database/types';
import type { StockChange } from '../inventory/stock-ledger';

type Db = QueryCreator<TenantDB>;

/** Lo que hace falta de una línea para mover su stock. */
export interface StockItem {
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  quantity: number;
  /** Los productos bajo pedido no llevan stock. */
  stockTracked: boolean;
}

/** Una línea ya comprobada contra el catálogo, con su precio en BOB. */
export interface ResolvedItem extends StockItem {
  index: number;
  code: string;
  name: string;
  originalPrice: number;
  originalCurrency: 'BOB' | 'USD';
  unitCents: number;
  notes: string | null;
  designs: DesignFile[];
}

/**
 * Descuenta el stock solo si alcanza: "where stock >= cantidad" en la misma
 * sentencia, así dos ventas a la vez no pueden dejarlo en negativo.
 */
export async function takeStock(db: Db, items: (StockItem & { index: number; name: string })[], field = 'items'): Promise<StockChange[]> {
  const changes: StockChange[] = [];
  for (const item of items) {
    if (!item.stockTracked) continue;
    const q = item.quantity;
    const result = item.variantId
      ? await db
          .updateTable('productVariants')
          .set((eb) => ({ stock: eb('stock', '-', q) }))
          .where('id', '=', item.variantId)
          .where('stock', '>=', q)
          .returning('stock')
          .executeTakeFirst()
      : await db
          .updateTable('products')
          .set((eb) => ({ stock: eb('stock', '-', q) }))
          .where('id', '=', item.productId)
          .where('stock', '>=', q)
          .returning('stock')
          .executeTakeFirst();
    if (result) {
      changes.push({ productId: item.productId, variantId: item.variantId, variantLabel: item.variantLabel, delta: -q, stockAfter: result.stock });
    } else {
      const left = item.variantId
        ? await db.selectFrom('productVariants').select('stock').where('id', '=', item.variantId).executeTakeFirst()
        : await db.selectFrom('products').select('stock').where('id', '=', item.productId).executeTakeFirst();
      const label = item.variantLabel ? `${item.name} (${item.variantLabel})` : item.name;
      const stock = left?.stock ?? 0;
      throw new ConflictException(
        fieldError(
          `${field}.${item.index}`,
          stock === 0 ? `${label} está agotado` : `Solo quedan ${stock} de ${label}`,
        ),
      );
    }
  }
  return changes;
}

/** Devuelve al stock lo que descontaron estas líneas (al cancelar o al cambiarlas). */
export async function releaseStock(db: Db, rows: (Omit<StockItem, 'productId'> & { productId: string | null })[]): Promise<StockChange[]> {
  const changes: StockChange[] = [];
  for (const row of rows) {
    if (!row.stockTracked || !row.productId) continue;
    const back = row.variantId
      ? await db
          .updateTable('productVariants')
          .set((eb) => ({ stock: eb('stock', '+', row.quantity) }))
          .where('id', '=', row.variantId)
          .returning('stock')
          .executeTakeFirst()
      : row.variantLabel === null
        ? await db
            .updateTable('products')
            .set((eb) => ({ stock: eb('stock', '+', row.quantity) }))
            .where('id', '=', row.productId)
            .returning('stock')
            .executeTakeFirst()
        : undefined;
    // Si la variante se borró del producto, no hay a dónde devolverlo.
    if (back) {
      changes.push({ productId: row.productId, variantId: row.variantId, variantLabel: row.variantLabel, delta: row.quantity, stockAfter: back.stock });
    }
  }
  return changes;
}
