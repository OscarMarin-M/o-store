import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PROMOTIONS_MAX,
  fieldError,
  promotionStatus,
  type PromotionDto,
  type PromotionInput,
  type PromotionQuoteDto,
  type PromotionQuoteInput,
  type PromotionRegularPriceDto,
} from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import { ExchangeRateService } from '../catalog/exchange-rate.service';
import { TenantDbService } from '../catalog/tenant-db.service';
import { todayInLaPaz } from '../common/today';
import type { TenantDB } from '../database/types';
import { categoryPaths, loadGroups, quotePromotions, type GroupRow } from './promotion-data';
import { fits } from './promotion-engine';

type Db = QueryCreator<TenantDB>;

/** Producto publicado con su precio más bajo y más alto, en centavos de BOB. */
interface PricedProduct {
  productId: string;
  categoryIds: string[];
  min: number;
  max: number;
}

/** Promociones de una tienda: las define el dueño y se descuentan solas al vender. */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly rates: ExchangeRateService,
  ) {}

  async list(storeId: string): Promise<PromotionDto[]> {
    const { db } = await this.tenants.forStore(storeId);
    return this.load(db);
  }

  async get(storeId: string, id: string): Promise<PromotionDto> {
    const { db } = await this.tenants.forStore(storeId);
    return this.one(db, id);
  }

  async create(storeId: string, input: PromotionInput): Promise<PromotionDto> {
    const tenant = await this.tenants.forStore(storeId);
    const id = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const { n } = await db.selectFrom('promotions').select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
      if (Number(n) >= PROMOTIONS_MAX) {
        throw new ConflictException(`Ya tienes ${PROMOTIONS_MAX} promociones. Borra las que terminaron para crear otra`);
      }
      const row = await db.insertInto('promotions').values(values(input)).returning('id').executeTakeFirstOrThrow();
      await this.saveGroups(db, row.id, input);
      return row.id;
    });
    return this.one(tenant.db, id);
  }

  /** Los pedidos que ya la usaron conservan su nombre y su descuento (copiados). */
  async update(storeId: string, id: string, input: PromotionInput): Promise<PromotionDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const result = await db.updateTable('promotions').set({ ...values(input), updatedAt: new Date() }).where('id', '=', id).executeTakeFirst();
      if (result.numUpdatedRows === 0n) throw new NotFoundException('Promoción no encontrada');
      await db.deleteFrom('promotionGroups').where('promotionId', '=', id).execute();
      await this.saveGroups(db, id, input);
    });
    return this.one(tenant.db, id);
  }

  async setActive(storeId: string, id: string, active: boolean): Promise<PromotionDto> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await db.updateTable('promotions').set({ active, updatedAt: new Date() }).where('id', '=', id).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw new NotFoundException('Promoción no encontrada');
    return this.one(db, id);
  }

  async remove(storeId: string, id: string): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await db.deleteFrom('promotions').where('id', '=', id).executeTakeFirst();
    if (result.numDeletedRows === 0n) throw new NotFoundException('Promoción no encontrada');
  }

  /** Cuánto costaría suelto lo que entra en estos grupos. */
  async preview(storeId: string, groups: GroupRow[]): Promise<PromotionRegularPriceDto> {
    const { db } = await this.tenants.forStore(storeId);
    return regularPrice(groups, await this.pricedProducts(db));
  }

  /**
   * Descuento de un carrito. Lo que ya no existe o no está a la venta se ignora: de avisar
   * se encarga la compra.
   */
  async quote(storeId: string, input: PromotionQuoteInput, scope: { public?: boolean } = {}): Promise<PromotionQuoteDto> {
    const { db } = await this.tenants.forStore(storeId, scope.public ? { public: true } : undefined);
    if (!input.items.length) return { applied: [], discount: 0, hint: null };
    const products = new Map(
      (
        await db
          .selectFrom('products')
          .select(['id', 'price', 'priceCurrency'])
          .where('id', 'in', [...new Set(input.items.map((i) => i.productId))])
          .where('status', '!=', 'archived')
          .execute()
      ).map((p) => [p.id, p]),
    );
    const variantIds = input.items.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const variants = new Map(
      variantIds.length
        ? (await db.selectFrom('productVariants').select(['id', 'price']).where('id', 'in', variantIds).execute()).map((v) => [v.id, v.price])
        : [],
    );
    const rate = await this.rateFor([...products.values()]);
    const items = input.items.flatMap((i) => {
      const product = products.get(i.productId);
      if (!product || (i.variantId && !variants.has(i.variantId))) return [];
      const price = Number((i.variantId ? variants.get(i.variantId) : null) ?? product.price);
      return [{ productId: i.productId, quantity: i.quantity, unitCents: Math.round(price * (product.priceCurrency === 'USD' ? rate : 1) * 100) }];
    });
    return quotePromotions(db, items, todayInLaPaz());
  }

  private async one(db: Db, id: string): Promise<PromotionDto> {
    const found = (await this.load(db, id))[0];
    if (!found) throw new NotFoundException('Promoción no encontrada');
    return found;
  }

  private async load(db: Db, id?: string): Promise<PromotionDto[]> {
    let query = db
      .selectFrom('promotions')
      .select([
        'id',
        'name',
        'price',
        'active',
        sql<string | null>`to_char(starts_on, 'YYYY-MM-DD')`.as('startsOn'),
        sql<string | null>`to_char(ends_on, 'YYYY-MM-DD')`.as('endsOn'),
      ])
      .orderBy('createdAt', 'desc');
    if (id) query = query.where('id', '=', id);
    const rows = await query.execute();
    if (!rows.length) return [];
    const [groups, products, categories, uses, priced] = await Promise.all([
      loadGroups(db, rows.map((r) => r.id)),
      db.selectFrom('products').innerJoin('promotionTargets as t', 't.productId', 'products.id').select(['products.id', 'products.name']).distinct().execute(),
      db.selectFrom('categories').select(['id', 'name']).execute(),
      this.uses(db),
      this.pricedProducts(db),
    ]);
    const named = (list: { id: string; name: string }[], ids: string[]) =>
      ids.flatMap((x) => list.filter((n) => n.id === x)).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const today = todayInLaPaz();
    return rows.map((r) => {
      const mine = groups.get(r.id) ?? [];
      return {
        id: r.id,
        name: r.name,
        price: Number(r.price),
        groups: mine.map((g) => ({
          quantity: g.quantity,
          scope: g.scope,
          products: named(products, g.productIds),
          categories: named(categories, g.categoryIds),
        })),
        startsOn: r.startsOn,
        endsOn: r.endsOn,
        active: r.active,
        status: promotionStatus(r, today),
        regular: regularPrice(mine, priced),
        uses: uses.get(r.id) ?? { orders: 0, saving: 0 },
      };
    });
  }

  private async uses(db: Db): Promise<Map<string, PromotionDto['uses']>> {
    const rows = await db
      .selectFrom('orders')
      .innerJoin(sql<{ value: unknown }>`lateral jsonb_array_elements(orders.promotions)`.as('p'), (join) => join.onTrue())
      .select([
        sql<string>`p.value->>'id'`.as('id'),
        sql<string>`count(*)`.as('orders'),
        sql<string>`sum((p.value->>'saving')::numeric)`.as('saving'),
      ])
      .where('orders.status', '!=', 'cancelled')
      .groupBy(sql`1`)
      .execute();
    return new Map(rows.map((r) => [r.id, { orders: Number(r.orders), saving: Number(r.saving) }]));
  }

  /** Productos publicados con su precio más bajo y más alto (sus variantes pueden variar). */
  private async pricedProducts(db: Db): Promise<PricedProduct[]> {
    const rows = await db
      .selectFrom('products as p')
      .leftJoin('productVariants as v', 'v.productId', 'p.id')
      .select(['p.id', 'p.categoryId', 'p.priceCurrency', sql<string>`min(coalesce(v.price, p.price))`.as('min'), sql<string>`max(coalesce(v.price, p.price))`.as('max')])
      .where('p.status', '=', 'active')
      .groupBy(['p.id', 'p.categoryId', 'p.priceCurrency'])
      .execute();
    const [pathOf, rate] = await Promise.all([categoryPaths(db), this.rateFor(rows)]);
    return rows.map((r) => {
      const factor = (r.priceCurrency === 'USD' ? rate : 1) * 100;
      return { productId: r.id, categoryIds: pathOf(r.categoryId), min: Math.round(Number(r.min) * factor), max: Math.round(Number(r.max) * factor) };
    });
  }

  private async rateFor(products: { priceCurrency: 'BOB' | 'USD' }[]): Promise<number> {
    return products.some((p) => p.priceCurrency === 'USD') ? (await this.rates.usdBob()).rate : 1;
  }

  private async saveGroups(db: Db, promotionId: string, input: PromotionInput): Promise<void> {
    for (const [position, g] of input.groups.entries()) {
      const selected = g.scope === 'selected';
      const productIds = selected ? g.productIds : [];
      const categoryIds = selected ? g.categoryIds : [];
      const found = await Promise.all([
        productIds.length ? db.selectFrom('products').select('id').where('id', 'in', productIds).execute() : [],
        categoryIds.length ? db.selectFrom('categories').select('id').where('id', 'in', categoryIds).execute() : [],
      ]);
      if (found[0].length + found[1].length !== productIds.length + categoryIds.length) {
        throw new BadRequestException(fieldError(`groups.${position}.productIds`, 'Algo de lo elegido ya no existe; quítalo y vuelve a elegir'));
      }
      const { id: groupId } = await db
        .insertInto('promotionGroups')
        .values({ promotionId, quantity: g.quantity, scope: g.scope, position })
        .returning('id')
        .executeTakeFirstOrThrow();
      const targets = [
        ...productIds.map((productId) => ({ groupId, productId, categoryId: null })),
        ...categoryIds.map((categoryId) => ({ groupId, productId: null, categoryId })),
      ];
      if (targets.length) await db.insertInto('promotionTargets').values(targets).execute();
    }
  }
}

function values(input: PromotionInput) {
  return { name: input.name, price: input.price, startsOn: input.startsOn, endsOn: input.endsOn, active: input.active };
}

function regularPrice(groups: GroupRow[], products: PricedProduct[]): PromotionRegularPriceDto {
  let from = 0;
  let to = 0;
  const counts = groups.map((g) => {
    const group = { quantity: g.quantity, all: g.scope === 'all', productIds: new Set(g.productIds), categoryIds: new Set(g.categoryIds) };
    const mine = products.filter((p) => fits(group, p));
    from += mine.reduce((n, p) => Math.min(n, p.min), Infinity) * g.quantity;
    to += mine.reduce((n, p) => Math.max(n, p.max), 0) * g.quantity;
    return mine.length;
  });
  const complete = counts.length > 0 && counts.every((n) => n > 0);
  return { from: complete ? from / 100 : null, to: complete ? to / 100 : null, products: counts };
}
