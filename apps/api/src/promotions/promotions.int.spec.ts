import {
  checkoutInputSchema,
  counterSaleSchema,
  orderInputSchema,
  orderListQuerySchema,
  orderUpdateSchema,
  productInputSchema,
  promotionInputSchema,
  promotionQuoteSchema,
  type CategoryDto,
  type ProductDto,
  type PromotionDto,
} from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import { CategoriesService } from '../catalog/categories.service';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import { todayInLaPaz } from '../common/today';
import type { AppConfig } from '../config/app-config';
import { DeliveryService } from '../delivery/delivery.service';
import type { DesignFilesService } from '../orders/design-files.service';
import { OrdersService } from '../orders/orders.service';
import { addDays } from '../reports/reports.service';
import { StorefrontService } from '../storefront/storefront.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { PromotionsService } from './promotions.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => p } as AppConfig;
const rates = { usdBob: async () => ({ rate: 7 }) } as unknown as ExchangeRateService;
const storeId = 'store-test';
const today = todayInLaPaz();

describe('formulario de promoción', () => {
  const base = { name: 'Dos', price: 180, groups: [{ quantity: 2, scope: 'all' }] };
  const errors = (input: object) => promotionInputSchema.safeParse({ ...base, ...input }).error?.issues.map((i) => i.path.join('.')) ?? [];

  it('pide al menos dos productos, algo elegido y fechas en orden', () => {
    expect(errors({})).toEqual([]);
    expect(errors({ groups: [{ quantity: 1, scope: 'all' }] })).toEqual(['groups.0.quantity']);
    expect(errors({ groups: [{ quantity: 2, scope: 'selected' }] })).toEqual(['groups.0.productIds']);
    expect(errors({ startsOn: '2026-12-24', endsOn: '2026-12-23' })).toEqual(['endsOn']);
    expect(errors({ price: 0 })).toEqual(['price']);
  });

  it('una docena del mismo producto no cabe en un pedido de la tienda', () => {
    const one = { quantity: 12, scope: 'selected', productIds: [crypto.randomUUID()] };
    expect(errors({ groups: [one] })).toEqual(['groups.0.quantity']);
    expect(errors({ groups: [{ ...one, productIds: [crypto.randomUUID(), crypto.randomUUID()] }] })).toEqual([]);
  });
});

describe('promociones (Postgres en memoria)', () => {
  let store: TestStore;
  let promotions: PromotionsService;
  let orders: OrdersService;
  let products: ProductsService;
  let categories: CategoriesService;
  let storefront: StorefrontService;
  let pickupId: string;
  let poleras: CategoryDto;
  let anime: CategoryDto;
  let kitsune: ProductDto;
  let luna: ProductDto;
  let sudadera: ProductDto;
  let two: PromotionDto;

  const item = (p: ProductDto, quantity = 1) => ({ productId: p.id, variantId: p.variants[0]?.id ?? null, quantity });
  const quote = (...items: object[]) => promotions.quote(storeId, promotionQuoteSchema.parse({ items }));
  const buy = (items: object[], extra: object = {}) =>
    orders.checkout(
      storeId,
      checkoutInputSchema.parse({ customerName: 'Lucía Mamani', customerPhone: '76543210', deliveryMethodId: pickupId, items, ...extra }),
    );
  const input = (extra: object) => promotionInputSchema.parse({ name: '2 poleras por Bs 180', price: 180, groups: [{ quantity: 2, scope: 'selected', categoryIds: [poleras.id] }], ...extra });

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config);
    categories = new CategoriesService(tenants);
    promotions = new PromotionsService(tenants, rates);
    orders = new OrdersService(tenants, rates, config, { withUrls: async () => [] } as unknown as DesignFilesService);
    storefront = new StorefrontService(tenants, rates, config);
    poleras = await categories.create(storeId, { name: 'Poleras', parentId: null });
    anime = await categories.create(storeId, { name: 'Anime', parentId: poleras.id });
    const make = (data: object) => products.create(storeId, productInputSchema.parse({ status: 'active', stock: 40, ...data }), user);
    kitsune = await make({ name: 'Kitsune', price: 100, categoryId: anime.id, optionNames: ['Talla'], variants: [{ optionValues: ['M'], stock: 40 }, { optionValues: ['XL'], stock: 40, price: 120 }] });
    luna = await make({ name: 'Luna', price: 100, categoryId: poleras.id });
    sudadera = await make({ name: 'Nube', price: 30, priceCurrency: 'USD' });
    pickupId = (await new DeliveryService(tenants).create(storeId, {
      name: 'Recojo', type: 'pickup', description: null, pickupAddress: 'Sopocachi', price: 0, freeFrom: null, asksCity: false, asksCarrier: false, active: true, zones: [],
    })).id;
    two = await promotions.create(storeId, input({}));
  }, 60_000);
  afterAll(() => store?.close());

  it('muestra lo que cuesta suelto y cuántos productos entran, con subcategorías y variantes', () => {
    expect(two).toMatchObject({
      status: 'active',
      groups: [{ quantity: 2, scope: 'selected', products: [], categories: [{ name: 'Poleras' }] }],
      regular: { from: 200, to: 240, products: [2] },
      uses: { orders: 0, saving: 0 },
    });
  });

  it('cotiza mezclando productos y tallas; lo que ya no existe no molesta', async () => {
    expect(await quote(item(kitsune), item(luna))).toEqual({ applied: [{ id: two.id, name: two.name, times: 1, saving: 20 }], discount: 20, hint: null });
    expect((await quote({ ...item(kitsune), variantId: kitsune.variants[1].id, quantity: 2 })).discount).toBe(60);
    expect(await quote(item(luna), { productId: crypto.randomUUID(), quantity: 3 })).toMatchObject({ discount: 0, hint: 'Agrega 1 más: 2 poleras por Bs 180' });
    expect(await quote()).toEqual({ applied: [], discount: 0, hint: null });
  });

  it('la compra online la descuenta sola y el pedido recuerda cuál fue', async () => {
    const { order } = await buy([item(kitsune), item(luna)], { expectedDiscount: 20 });
    expect(order).toMatchObject({ subtotal: 200, discount: 20, total: 180, promotions: [{ name: two.name, saving: 20 }] });
    expect((await promotions.get(storeId, two.id)).uses).toEqual({ orders: 1, saving: 20 });
  });

  it('si la promoción cambió y saldría más caro, no cobra otro total ni toca el stock', async () => {
    await promotions.setActive(storeId, two.id, false);
    await expect(buy([item(luna, 2)], { expectedDiscount: 20 })).rejects.toThrow('Una promoción de tu carrito cambió');
    expect((await products.get(storeId, luna.id)).stock).toBe(39);
    // Sin descuento visto (o si ahora ahorra más), compra al precio de hoy.
    expect((await buy([item(luna, 2)])).order).toMatchObject({ discount: 0, total: 200, promotions: [] });
    expect((await promotions.get(storeId, two.id)).status).toBe('paused');
    await promotions.setActive(storeId, two.id, true);
  });

  it('en Vender y en el pedido manual, el descuento propuesto queda con su nombre; una rebaja, no', async () => {
    const sell = (discount: number) =>
      orders.createCounterSale(storeId, counterSaleSchema.parse({ items: [item(kitsune), item(luna)], paymentMethod: 'cash', discount }), user);
    expect((await sell(20)).promotions).toMatchObject([{ name: two.name }]);
    expect((await sell(15)).promotions).toEqual([]);

    const created = await orders.create(storeId, orderInputSchema.parse({ customerName: 'Ana', items: [item(luna, 2)], discount: 20 }), user);
    expect(created.promotions).toHaveLength(1);
    const edit = (data: object) => ({ customerName: 'Ana María', discount: 20, ...data });
    const renamed = await orders.update(storeId, created.id, orderUpdateSchema.parse(edit({ version: created.version })), user);
    expect(renamed.promotions).toHaveLength(1);
    // Con una sola unidad ya no hay promoción: el descuento escrito pasa a ser una rebaja.
    const fewer = await orders.update(storeId, created.id, orderUpdateSchema.parse(edit({ version: renamed.version, items: [item(luna)] })), user);
    expect(fewer).toMatchObject({ total: 80, promotions: [] });
  });

  it('las fechas incluyen el primer y el último día', async () => {
    const dates = async (startsOn: string | null, endsOn: string | null) => {
      const saved = await promotions.update(storeId, two.id, input({ startsOn, endsOn }));
      return [saved.status, (await quote(item(luna, 2))).discount];
    };
    expect(await dates(today, today)).toEqual(['active', 20]);
    expect(await dates(addDays(today, 1), null)).toEqual(['scheduled', 0]);
    expect(await dates(null, addDays(today, -1))).toEqual(['ended', 0]);
    expect(await dates(null, addDays(today, 3))).toEqual(['active', 20]);
  });

  it('la ficha del producto anuncia sus promociones vigentes', async () => {
    expect((await storefront.product(storeId, kitsune.slug)).promotions).toEqual([{ name: two.name, endsOn: addDays(today, 3) }]);
    expect((await storefront.product(storeId, sudadera.slug)).promotions).toEqual([]);
  });

  it('combo con un producto en dólares, al cambio del día', async () => {
    const combo = await promotions.create(
      storeId,
      promotionInputSchema.parse({
        name: 'Polera + sudadera por Bs 280',
        price: 280,
        groups: [
          { quantity: 1, scope: 'selected', categoryIds: [poleras.id] },
          { quantity: 1, scope: 'selected', productIds: [sudadera.id] },
        ],
      }),
    );
    expect(combo.regular).toEqual({ from: 310, to: 330, products: [2, 1] });
    expect((await quote(item(luna), item(sudadera))).applied).toMatchObject([{ name: combo.name, saving: 30 }]);
    expect(await promotions.preview(storeId, [{ quantity: 3, scope: 'all', productIds: [], categoryIds: [] }])).toEqual({ from: 300, to: 630, products: [3] });
    await promotions.remove(storeId, combo.id);
    expect((await promotions.list(storeId)).map((p) => p.id)).toEqual([two.id]);
  });

  it('al borrar su categoría no pasa a valer para toda la tienda', async () => {
    const other = await categories.create(storeId, { name: 'Gorras', parentId: null });
    const caps = await promotions.create(storeId, input({ name: '2 gorras', price: 1, groups: [{ quantity: 2, scope: 'selected', categoryIds: [other.id] }] }));
    await categories.remove(storeId, other.id);
    expect((await promotions.get(storeId, caps.id)).regular).toEqual({ from: null, to: null, products: [0] });
    expect((await quote(item(sudadera, 2))).discount).toBe(0);
  });

  it('rechaza lo que ya no existe y guarda el pedido aunque se borre la promoción', async () => {
    await expect(promotions.create(storeId, input({ groups: [{ quantity: 2, scope: 'selected', productIds: [crypto.randomUUID()] }] }))).rejects.toMatchObject({
      response: { fields: { 'groups.0.productIds': expect.any(String) } },
    });
    await promotions.remove(storeId, two.id);
    const [first] = (await orders.list(storeId, orderListQuerySchema.parse({ view: 'to_collect', sort: 'createdAt', dir: 'asc' }))).items;
    expect((await orders.get(storeId, first.id)).promotions).toMatchObject([{ name: two.name, saving: 20 }]);
    await expect(promotions.get(storeId, two.id)).rejects.toThrow('Promoción no encontrada');
  });
});
