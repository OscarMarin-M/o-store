import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  fieldError,
  purchaseCosts,
  type Page,
  type PurchaseDto,
  type PurchaseInput,
  type PurchaseListQuery,
  type PurchasesOverviewDto,
  type PurchaseSummaryDto,
  photoAt,
} from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { TenantDbService } from '../catalog/tenant-db.service';
import { paginate } from '../common/paginate';
import { AppConfig } from '../config/app-config';
import type { TenantDB } from '../database/types';
import { addLotResults, loadCostBook } from './cost-book';
import { recordStock, type StockChange } from './stock-ledger';

type Db = QueryCreator<TenantDB>;

/** La fecha como texto AAAA-MM-DD (el driver la convertiría en Date a medianoche local). */
const purchasedOn = sql<string>`to_char(purchases.purchased_on, 'YYYY-MM-DD')`;

/**
 * Compras por lote: mercadería terminada que llega, con su costo por unidad.
 * Solo el dueño (son costos). Registrar suma el stock; anular lo resta.
 */
@Injectable()
export class PurchasesService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly config: AppConfig,
  ) {}

  async list(storeId: string, query: PurchaseListQuery): Promise<Page<PurchaseSummaryDto>> {
    const { db } = await this.tenants.forStore(storeId);
    let base = db.selectFrom('purchases');
    if (query.q) {
      const q = `%${query.q.toLowerCase()}%`;
      const n = Number(query.q.replace('#', ''));
      base = base.where((eb) =>
        eb.or([
          eb(sql`lower(coalesce(purchases.supplier, ''))`, 'like', q),
          eb.exists(
            eb
              .selectFrom('purchaseItems')
              .select(sql`1`.as('one'))
              .whereRef('purchaseItems.purchaseId', '=', 'purchases.id')
              .where(sql`lower(purchase_items.product_name)`, 'like', q),
          ),
          ...(Number.isInteger(n) && n > 0 ? [eb('purchases.number', '=', n)] : []),
        ]),
      );
    }
    const [page, book] = await Promise.all([
      paginate(
        base,
        (qb) =>
          qb
            .select([
              'purchases.id',
              'purchases.number',
              purchasedOn.as('purchasedOn'),
              'purchases.supplier',
              'purchases.units',
              'purchases.total',
              'purchases.cancelledAt',
              'purchases.createdAt',
              // Con el constructor (no SQL suelto) para que lleve el esquema de la tienda.
              (eb) =>
                sql<string[]>`array(${eb
                  .selectFrom('purchaseItems')
                  .select('purchaseItems.productName')
                  .distinct()
                  .whereRef('purchaseItems.purchaseId', '=', 'purchases.id')
                  .orderBy('purchaseItems.productName')})`.as('names'),
            ])
            .orderBy('purchases.purchasedOn', query.dir)
            .orderBy('purchases.number', query.dir),
        query,
        (r) => ({
          id: r.id,
          number: r.number,
          purchasedOn: r.purchasedOn,
          supplier: r.supplier,
          units: r.units,
          total: Number(r.total),
          products: summarize(r.names),
          cancelledAt: r.cancelledAt ? new Date(r.cancelledAt).toISOString() : null,
          createdAt: new Date(r.createdAt).toISOString(),
          results: null,
        }),
      ),
      loadCostBook(db),
    ]);
    return {
      ...page,
      items: page.items.map((p) => ({ ...p, results: p.cancelledAt ? null : (book.purchases.get(p.id) ?? null) })),
    };
  }

  /** Todas las compras vigentes juntas: lo invertido y cómo va. */
  async overview(storeId: string): Promise<PurchasesOverviewDto> {
    const { db } = await this.tenants.forStore(storeId);
    const [rows, book] = await Promise.all([
      db.selectFrom('purchases').select(['id', 'total', 'units']).where('cancelledAt', 'is', null).execute(),
      loadCostBook(db),
    ]);
    const results = addLotResults(rows.map((r) => book.purchases.get(r.id)).filter((r) => r !== undefined));
    return {
      ...results,
      lots: rows.length,
      invested: Math.round(rows.reduce((n, r) => n + Number(r.total) * 100, 0)) / 100,
      units: rows.reduce((n, r) => n + r.units, 0),
    };
  }

  async get(storeId: string, id: string): Promise<PurchaseDto> {
    const { db } = await this.tenants.forStore(storeId);
    const purchase = await db
      .selectFrom('purchases')
      .selectAll()
      .select(purchasedOn.as('purchasedOnText'))
      .where('id', '=', id)
      .executeTakeFirst();
    if (!purchase) throw new NotFoundException('Compra no encontrada');
    const [items, costs, book] = await Promise.all([
      db
        .selectFrom('purchaseItems as i')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .select([
          'i.id',
          'i.productId',
          'i.productName',
          'p.code as productCode',
          'p.images',
          'i.variantId',
          'i.variantLabel',
          'i.quantity',
          'i.baseCost',
          'i.unitCost',
        ])
        .where('i.purchaseId', '=', id)
        .orderBy('i.position')
        .execute(),
      db.selectFrom('purchaseCosts').select(['concept', 'amount', 'perUnit']).where('purchaseId', '=', id).orderBy('position').execute(),
      loadCostBook(db),
    ]);
    const active = !purchase.cancelledAt;
    return {
      id: purchase.id,
      number: purchase.number,
      purchasedOn: purchase.purchasedOnText,
      supplier: purchase.supplier,
      note: purchase.note,
      units: purchase.units,
      total: Number(purchase.total),
      sharedPerUnit: Number(purchase.sharedPerUnit),
      products: summarize(items.map((i) => i.productName)),
      items: items.map((i) => ({
        productId: i.productId,
        productName: i.productName,
        productCode: i.productCode ?? null,
        variantId: i.variantId,
        variantLabel: i.variantLabel,
        coverUrl: photoAt(this.config.publicAssetUrl(i.images?.[0] ?? null), 640),
        quantity: i.quantity,
        baseCost: Number(i.baseCost),
        unitCost: Number(i.unitCost),
        results: active ? (book.lines.get(i.id) ?? null) : null,
      })),
      costs: costs.map((c) => ({ concept: c.concept, amount: Number(c.amount), perUnit: c.perUnit })),
      createdByEmail: purchase.createdByEmail,
      cancelledAt: purchase.cancelledAt ? new Date(purchase.cancelledAt).toISOString() : null,
      cancelledByEmail: purchase.cancelledByEmail,
      createdAt: new Date(purchase.createdAt).toISOString(),
      results: active ? (book.purchases.get(purchase.id) ?? null) : null,
    };
  }

  /** Registra la compra y suma el stock de cada línea, todo en una transacción. */
  async create(storeId: string, input: PurchaseInput, user: AuthUser): Promise<PurchaseDto> {
    const tenant = await this.tenants.forStore(storeId);
    const breakdown = purchaseCosts(input.items, input.costs, input.baseTotal);
    const id = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      // Validar y bloquear cada producto o variante antes de escribir nada.
      const lines: { productName: string; variantLabel: string | null; hasVariants: boolean }[] = [];
      for (const [i, item] of input.items.entries()) {
        const product = await db
          .selectFrom('products')
          .select(['id', 'name', 'madeToOrder', 'optionNames', 'status'])
          .where('id', '=', item.productId)
          .forUpdate()
          .executeTakeFirst();
        if (!product || product.status === 'archived') {
          throw new BadRequestException(fieldError(`items.${i}.productId`, 'Ese producto ya no está en el catálogo'));
        }
        if (product.madeToOrder) {
          throw new BadRequestException(fieldError(`items.${i}.productId`, `«${product.name}» es bajo pedido: no lleva stock`));
        }
        const hasVariants = product.optionNames.length > 0;
        let variantLabel: string | null = null;
        if (hasVariants) {
          if (!item.variantId) throw new BadRequestException(fieldError(`items.${i}.variantId`, `Elige la variante de «${product.name}»`));
          const variant = await db
            .selectFrom('productVariants')
            .select(['optionValues'])
            .where('id', '=', item.variantId)
            .where('productId', '=', product.id)
            .forUpdate()
            .executeTakeFirst();
          if (!variant) throw new BadRequestException(fieldError(`items.${i}.variantId`, `Esa variante de «${product.name}» ya no existe`));
          variantLabel = variant.optionValues.join(' / ');
        }
        lines.push({ productName: product.name, variantLabel, hasVariants });
      }

      const purchase = await db
        .insertInto('purchases')
        .values({
          purchasedOn: input.purchasedOn,
          supplier: input.supplier,
          note: input.note,
          units: breakdown.units,
          total: breakdown.total,
          sharedPerUnit: breakdown.sharedPerUnit,
          createdBy: user.id,
          createdByEmail: user.email,
        })
        .returning(['id', 'number'])
        .executeTakeFirstOrThrow();

      await db
        .insertInto('purchaseItems')
        .values(
          input.items.map((item, i) => ({
            purchaseId: purchase.id,
            productId: item.productId,
            variantId: lines[i].hasVariants ? item.variantId : null,
            productName: lines[i].productName,
            variantLabel: lines[i].variantLabel,
            quantity: item.quantity,
            baseCost: item.baseCost,
            unitCost: breakdown.unitCosts[i],
            position: i,
          })),
        )
        .execute();
      if (input.costs.length) {
        await db
          .insertInto('purchaseCosts')
          .values(input.costs.map((c, i) => ({ purchaseId: purchase.id, concept: c.concept, amount: c.amount, perUnit: c.perUnit, position: i })))
          .execute();
      }

      const changes: StockChange[] = [];
      for (const [i, item] of input.items.entries()) {
        changes.push(await addStock(db, item.productId, lines[i].hasVariants ? item.variantId : null, lines[i].variantLabel, item.quantity));
      }
      await recordStock(db, changes, {
        reason: 'purchase',
        purchaseId: purchase.id,
        note: `Compra #${String(purchase.number).padStart(4, '0')}`,
        actor: user,
        origin: 'admin',
      });
      return purchase.id;
    });
    return this.get(storeId, id);
  }

  /**
   * Anula la compra: resta lo que sumó. Si ya se vendió parte de alguna línea, no
   * se puede (el stock quedaría negativo): se corrige con un conteo.
   */
  async cancel(storeId: string, id: string, user: AuthUser): Promise<PurchaseDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const purchase = await db
        .selectFrom('purchases')
        .select(['id', 'number', 'cancelledAt'])
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!purchase) throw new NotFoundException('Compra no encontrada');
      if (purchase.cancelledAt) throw new ConflictException('Esta compra ya está anulada');
      const items = await db
        .selectFrom('purchaseItems')
        .select(['productId', 'variantId', 'variantLabel', 'productName', 'quantity'])
        .where('purchaseId', '=', id)
        .orderBy('position')
        .execute();
      const changes: StockChange[] = [];
      for (const item of items) {
        const current = await currentStock(db, item.productId, item.variantId);
        if (current !== null && current < item.quantity) {
          const what = item.variantLabel ? `${item.productName} (${item.variantLabel})` : item.productName;
          throw new ConflictException(
            `Ya no quedan las ${item.quantity} unidades de ${what}: hay ${current}. Corrige el stock con un conteo en vez de anular`,
          );
        }
        changes.push(await addStock(db, item.productId, item.variantId, item.variantLabel, -item.quantity));
      }
      await db.updateTable('purchases').set({ cancelledAt: new Date(), cancelledByEmail: user.email }).where('id', '=', id).execute();
      await recordStock(db, changes, {
        reason: 'purchase',
        purchaseId: id,
        note: `Compra #${String(purchase.number).padStart(4, '0')} anulada`,
        actor: user,
        origin: 'admin',
      });
    });
    return this.get(storeId, id);
  }
}

/** Stock actual, bloqueando la fila; null si la variante ya no existe. */
async function currentStock(db: Db, productId: string, variantId: string | null): Promise<number | null> {
  const row = variantId
    ? await db.selectFrom('productVariants').select('stock').where('id', '=', variantId).forUpdate().executeTakeFirst()
    : await db.selectFrom('products').select('stock').where('id', '=', productId).forUpdate().executeTakeFirst();
  return row?.stock ?? null;
}

/** Suma (o resta) al stock del producto o la variante y devuelve el cambio. */
async function addStock(db: Db, productId: string, variantId: string | null, variantLabel: string | null, delta: number): Promise<StockChange> {
  if (variantId) {
    const row = await db
      .updateTable('productVariants')
      .set((eb) => ({ stock: eb('stock', '+', delta), updatedAt: new Date() }))
      .where('id', '=', variantId)
      .returning('stock')
      .executeTakeFirst();
    // La variante se borró: la compra sigue, sin stock que tocar.
    return { productId, variantId, variantLabel, delta: row ? delta : 0, stockAfter: row?.stock ?? 0 };
  }
  const row = await db
    .updateTable('products')
    .set((eb) => ({ stock: eb('stock', '+', delta), updatedAt: new Date() }))
    .where('id', '=', productId)
    .returning('stock')
    .executeTakeFirstOrThrow();
  return { productId, variantId: null, variantLabel, delta, stockAfter: row.stock };
}

/** «Sudadera Cadenas, Polera Lain y 2 más» */
function summarize(names: string[]): string {
  const unique = [...new Set(names)];
  return unique.length <= 2 ? unique.join(', ') : `${unique.slice(0, 2).join(', ')} y ${unique.length - 2} más`;
}
