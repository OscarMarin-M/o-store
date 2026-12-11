import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  fieldError,
  type Page,
  type StockMovementDto,
  type StockMovementInput,
  type StockMovementListQuery,
} from '@o-stores/contracts';
import { sql } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { TenantDbService } from '../catalog/tenant-db.service';
import { paginate } from '../common/paginate';
import { searchTerm } from '../customers/customers.service';
import { recordStock } from './stock-ledger';

/**
 * Inventario: historial de movimientos de stock y registro manual de entradas,
 * conteos y mermas. Las ventas y cancelaciones las anota OrdersService.
 */
@Injectable()
export class InventoryService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string, query: StockMovementListQuery): Promise<Page<StockMovementDto>> {
    const { db, schema } = await this.tenants.forStore(storeId);
    let base = db
      .selectFrom('stockMovements as m')
      .innerJoin('products as p', 'p.id', 'm.productId')
      .leftJoin('orders as o', 'o.id', 'm.orderId')
      .leftJoin('purchases as pu', 'pu.id', 'm.purchaseId');
    if (query.reason) base = base.where('m.reason', '=', query.reason);
    if (query.productId) base = base.where('m.productId', '=', query.productId);
    if (query.q) {
      base = base.where(
        sql<boolean>`${sql.id(schema, 'search_text')}(${sql.ref('p.name')} || ' ' || ${sql.ref('p.code')} || ' ' || coalesce(${sql.ref('m.variant_label')}, '')) like ${searchTerm(schema, query.q)}`,
      );
    }
    return paginate(
      base,
      (qb) =>
        qb
          .select([
            'm.id',
            'm.productId',
            'p.name as productName',
            'p.code as productCode',
            'm.variantId',
            'm.variantLabel',
            'm.delta',
            'm.stockAfter',
            'm.reason',
            'm.orderId',
            'o.number as orderNumber',
            'm.purchaseId',
            'pu.number as purchaseNumber',
            'm.note',
            'm.createdByEmail',
            'm.origin',
            'm.createdAt',
          ])
          .orderBy('m.createdAt', query.dir)
          .orderBy('m.seq', query.dir),
      query,
      (r) => ({
        ...r,
        orderNumber: r.orderNumber ?? null,
        purchaseId: r.purchaseId ?? null,
        purchaseNumber: r.purchaseNumber ?? null,
        createdAt: new Date(r.createdAt).toISOString(),
      }),
    );
  }

  /** Entrada, conteo o merma. Bloquea la fila para que una venta a la vez no se pierda. */
  async record(storeId: string, input: StockMovementInput, user: AuthUser): Promise<StockMovementDto> {
    const tenant = await this.tenants.forStore(storeId);
    const id = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const product = await db
        .selectFrom('products')
        .select(['id', 'stock', 'madeToOrder', 'optionNames', 'status'])
        .where('id', '=', input.productId)
        .forUpdate()
        .executeTakeFirst();
      if (!product || product.status === 'archived') throw new NotFoundException('Producto no encontrado');
      if (product.madeToOrder) {
        throw new BadRequestException(fieldError('productId', 'Este producto es bajo pedido: no lleva stock'));
      }
      const hasVariants = product.optionNames.length > 0;
      if (hasVariants && !input.variantId) throw new BadRequestException(fieldError('variantId', 'Elige la variante'));

      let current: number;
      let variantLabel: string | null = null;
      if (hasVariants && input.variantId) {
        const variant = await db
          .selectFrom('productVariants')
          .select(['stock', 'optionValues'])
          .where('id', '=', input.variantId)
          .where('productId', '=', product.id)
          .forUpdate()
          .executeTakeFirst();
        if (!variant) throw new BadRequestException(fieldError('variantId', 'Esa variante ya no existe'));
        current = variant.stock;
        variantLabel = variant.optionValues.join(' / ');
      } else {
        current = product.stock;
      }

      const delta = input.reason === 'restock' ? input.quantity : input.reason === 'loss' ? -input.quantity : input.quantity - current;
      if (delta === 0) throw new BadRequestException(fieldError('quantity', `El stock ya es ${current}`));
      const after = current + delta;
      if (after < 0) throw new ConflictException(fieldError('quantity', `Solo hay ${current} en stock`));

      if (hasVariants && input.variantId) {
        await db.updateTable('productVariants').set({ stock: after, updatedAt: new Date() }).where('id', '=', input.variantId).execute();
      } else {
        await db.updateTable('products').set({ stock: after, updatedAt: new Date() }).where('id', '=', product.id).execute();
      }
      const [movementId] = await recordStock(
        db,
        [{ productId: product.id, variantId: hasVariants ? input.variantId : null, variantLabel, delta, stockAfter: after }],
        { reason: input.reason, note: input.note, actor: user, origin: 'admin' },
      );
      return movementId;
    });
    // El movimiento recién creado es el más nuevo de su producto: está en la primera página.
    const page = await this.list(storeId, { page: 1, pageSize: 25, sort: 'createdAt', dir: 'desc', productId: input.productId });
    const found = page.items.find((m) => m.id === id);
    if (!found) throw new NotFoundException('Movimiento no encontrado');
    return found;
  }
}
