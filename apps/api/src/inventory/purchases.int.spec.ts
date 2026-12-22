import { counterSaleSchema, productInputSchema, purchaseCosts, purchaseInputSchema, purchaseListQuerySchema, savedEmblemInputSchema, orderListQuerySchema, type ProductDto } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { SupabaseAdmin } from '../database/database.module';
import type { DesignFilesService } from '../orders/design-files.service';
import { OrdersService } from '../orders/orders.service';
import { EmblemLibraryService } from '../store-modules/apparel/emblem-library.service';
import { ReportsService, todayInLaPaz } from '../reports/reports.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { PurchasesService } from './purchases.service';

/* Compras por lote, encomiendas despachadas y biblioteca de emblemas contra Postgres en memoria. */

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const rates = { usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }) } as unknown as ExchangeRateService;
const designs = { withUrls: async () => [] } as unknown as DesignFilesService;

describe('purchaseCosts', () => {
  it('reparte la manufactura del lote a partes iguales y suma la de cada unidad', () => {
    const r = purchaseCosts(
      [
        { quantity: 2, baseCost: 60 },
        { quantity: 1, baseCost: 45 },
      ],
      [
        { amount: 15, perUnit: true },
        { amount: 30, perUnit: false },
      ],
    );
    expect(r.units).toBe(3);
    expect(r.sharedPerUnit).toBe(25);
    expect(r.unitCosts).toEqual([85, 70]);
    expect(r.total).toBe(240);
  });

  it('con lo pagado exacto, el total es ese aunque cada unidad se redondee', () => {
    // 1 docena a Bs 215 + 2 sueltas a Bs 20 = Bs 255 por 14 (18,2142… c/u).
    const r = purchaseCosts([{ quantity: 14, baseCost: 18.21 }], [{ amount: 5, perUnit: true }], 255);
    expect(r.unitCosts).toEqual([23.21]);
    expect(r.total).toBe(325);
    const input = { purchasedOn: '2026-12-22', items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 14, baseCost: 18.21 }] };
    expect(purchaseInputSchema.safeParse({ ...input, baseTotal: 255 }).success).toBe(true);
    expect(purchaseInputSchema.safeParse({ ...input, baseTotal: 270 }).error?.issues[0].path).toEqual(['baseTotal']);
  });

  it('no redondea el total aunque el reparto tenga decimales', () => {
    const r = purchaseCosts([{ quantity: 3, baseCost: 0 }], [{ amount: 10, perUnit: false }]);
    expect(r.unitCosts).toEqual([3.33]);
    expect(r.total).toBe(10);
  });
});

describe('compras, encomiendas y emblemas (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let purchases: PurchasesService;
  let orders: OrdersService;
  let sudadera: ProductDto;
  const storeId = 'store-test';

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    purchases = new PurchasesService(tenants, config);
    orders = new OrdersService(tenants, rates, config, designs);
    sudadera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Sudadera Cadenas',
        price: 300,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['S'], stock: 0 },
          { optionValues: ['M'], stock: 1 },
        ],
      }),
    );
  });

  afterAll(() => store?.close());

  it('registra la compra, suma el stock y guarda el costo por unidad', async () => {
    const [s, m] = sudadera.variants;
    const p = await purchases.create(
      storeId,
      purchaseInputSchema.parse({
        purchasedOn: '2026-12-10',
        supplier: 'Taller Max',
        items: [
          { productId: sudadera.id, variantId: s.id, quantity: 2, baseCost: 60 },
          { productId: sudadera.id, variantId: m.id, quantity: 3, baseCost: 60 },
        ],
        costs: [
          { concept: 'Estampado', amount: 15, perUnit: true },
          { concept: 'Transporte', amount: 25, perUnit: false },
        ],
      }),
      user,
    );
    expect(p.number).toBe(1);
    expect(p.units).toBe(5);
    expect(p.total).toBe(400);
    expect(p.items.map((i) => [i.variantLabel, i.unitCost])).toEqual([
      ['S', 80],
      ['M', 80],
    ]);
    const after = await products.get(storeId, sudadera.id);
    expect(after.variants.map((v) => v.stock)).toEqual([2, 4]);
    const page = await purchases.list(storeId, purchaseListQuerySchema.parse({ q: 'cadenas' }));
    expect(page.items[0]).toMatchObject({ number: 1, products: 'Sudadera Cadenas', supplier: 'Taller Max' });
  });

  it('anular resta lo sumado, y no se puede si ya se vendió', async () => {
    const [s] = sudadera.variants;
    const p = await purchases.create(
      storeId,
      purchaseInputSchema.parse({ purchasedOn: '2026-12-10', items: [{ productId: sudadera.id, variantId: s.id, quantity: 1 }] }),
      user,
    );
    const cancelled = await purchases.cancel(storeId, p.id, user);
    expect(cancelled.cancelledAt).not.toBeNull();
    expect((await products.get(storeId, sudadera.id)).variants[0].stock).toBe(2);
    await expect(purchases.cancel(storeId, p.id, user)).rejects.toThrow('ya está anulada');

    // La primera compra sumó 2 S: si se venden, ya no se puede anular.
    const first = (await purchases.list(storeId, purchaseListQuerySchema.parse({}))).items.find((x) => x.number === 1);
    // Se vendió una S (el stock baja de 2 a 1).
    const tenant = await (store.tenants as unknown as TenantDbService).forStore(storeId);
    await tenant.db.updateTable('productVariants').set({ stock: 1 }).where('id', '=', sudadera.variants[0].id).execute();
    await expect(purchases.cancel(storeId, first?.id ?? '', user)).rejects.toThrow('Ya no quedan las 2 unidades de Sudadera Cadenas (S): hay 1');
  });

  it('cada venta sale del lote más antiguo: el lote y Reportes muestran la ganancia', async () => {
    const polera = await products.create(storeId, productInputSchema.parse({ name: 'Polera Lain', price: 100, status: 'active', stock: 1 }));
    const p = await purchases.create(
      storeId,
      purchaseInputSchema.parse({
        purchasedOn: '2026-12-22',
        items: [{ productId: polera.id, quantity: 4, baseCost: 30 }],
        costs: [{ concept: 'Estampado DTF', amount: 5, perUnit: true }],
      }),
      user,
    );
    expect(p.results).toMatchObject({ sold: 0, remaining: 4, remainingCost: 140, profit: 0 });

    // Vende 2 con Bs 20 de descuento (Bs 90 c/u): la primera es la que ya había, sin costo.
    await orders.createCounterSale(
      storeId,
      counterSaleSchema.parse({ items: [{ productId: polera.id, quantity: 2 }], paymentMethod: 'cash', discount: 20 }),
      user,
    );
    const after = await purchases.get(storeId, p.id);
    expect(after.results).toMatchObject({ sold: 1, remaining: 3, revenue: 90, soldCost: 35, profit: 55, remainingCost: 105 });
    expect(after.items[0].results).toMatchObject({ sold: 1, remaining: 3 });
    const listed = (await purchases.list(storeId, purchaseListQuerySchema.parse({ q: 'lain' }))).items[0];
    expect(listed.results?.profit).toBe(55);
    const overview = await purchases.overview(storeId);
    expect(overview.sold).toBeGreaterThanOrEqual(1);
    expect(overview.invested).toBeGreaterThanOrEqual(140);

    const today = todayInLaPaz();
    const report = await new ReportsService(store.tenants as unknown as TenantDbService).sales(storeId, today, today);
    expect(report.profit).toEqual({ revenue: 90, cost: 35, profit: 55, costedUnits: 1, uncostedUnits: 1, uncostedRevenue: 90 });
  });

  it('una encomienda enviada sale de «por entregar» y cuenta como despachada', async () => {
    const view = (v: string) => orders.list(storeId, orderListQuerySchema.parse({ view: v }));
    const before = (await view('to_deliver')).total;
    const tenant = await (store.tenants as unknown as TenantDbService).forStore(storeId);
    const base = {
      customerName: 'Ana',
      customerPhone: '70000000',
      subtotal: 100,
      total: 100,
      deliveryType: 'delivery' as const,
      status: 'shipped' as const,
      channel: 'admin' as const,
    };
    await tenant.db.insertInto('orders').values([{ ...base, deliveryCarrier: 'Trans Copacabana' }, { ...base }] as never).execute();
    expect((await view('to_deliver')).total).toBe(before + 1);
    expect((await view('delivered')).items.some((o) => o.status === 'shipped')).toBe(true);
  });

  it('guarda emblemas sin crear productos y solo acepta imágenes de la tienda', async () => {
    const library = new EmblemLibraryService(store.tenants as unknown as TenantDbService, config);
    const input = (imagePath: string) => savedEmblemInputSchema.parse({ name: 'Cadenas', imagePath, width: 1200, height: 1200 });
    const saved = await library.create(storeId, input(`${storeId}/products/a.png`));
    expect(saved.imageUrl).toBe(`https://cdn/${storeId}/products/a.png`);
    await expect(library.create(storeId, input('otra/products/a.png'))).rejects.toThrow();
    expect((await library.list(storeId)).map((e) => e.name)).toEqual(['Cadenas']);
    await library.archive(storeId, saved.id);
    expect(await library.list(storeId)).toEqual([]);
  });
});
