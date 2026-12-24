import {
  counterSaleSchema,
  orderInputSchema,
  orderStatusInputSchema,
  orderUpdateSchema,
  productInputSchema,
  purchaseInputSchema,
  stockMovementInputSchema,
  type OrderDto,
  type ProductDto,
  type PurchaseDto,
} from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { DesignFilesService } from '../orders/design-files.service';
import { OrdersService } from '../orders/orders.service';
import { todayInLaPaz } from '../common/today';
import { ReportsService } from '../reports/reports.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { InventoryService } from './inventory.service';
import { PurchasesService } from './purchases.service';

/*
 * Las cuentas de un lote de principio a fin, con los servicios reales contra Postgres en
 * memoria. El lote es el que Oscar registró el 2026-12-22: 115 sudaderas de dos diseños,
 * cobradas por docena según la talla, con estampado, planchado y transporte.
 */

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const rates = { usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }) } as unknown as ExchangeRateService;
const designs = { withUrls: async () => [] } as unknown as DesignFilesService;
const storeId = 'store-test';

/** Talla → [unidades compradas, precio de la docena, stock que ya había sin costo]. */
const PHOENIX = { S: [10, 360, 7], M: [15, 370, 4], L: [35, 380, 7] } as const;
const OMNIMON = { S: [15, 700, 19], M: [10, 750, 0], L: [25, 770, 0], XL: [5, 780, 0] } as const;
const cents = (n: number) => Math.round(n * 100) / 100;

describe('ganancia de un lote de principio a fin (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let purchases: PurchasesService;
  let orders: OrdersService;
  let inventory: InventoryService;
  let reports: ReportsService;
  let phoenix: ProductDto;
  let omnimon: ProductDto;
  let lot: PurchaseDto;

  const variant = (p: ProductDto, size: string) => p.variants.find((v) => v.optionValues[1] === size)?.id ?? null;
  const line = (p: ProductDto, size: string, quantity: number) => ({ productId: p.id, variantId: variant(p, size), quantity });
  const sizes = (plan: Record<string, readonly [number, number, number]>) =>
    Object.entries(plan).map(([size, [, , stock]]) => ({ optionValues: ['Negro', size], stock }));
  const lines = (p: ProductDto, plan: Record<string, readonly [number, number, number]>) =>
    Object.entries(plan).map(([size, [units, dozen]]) => ({ ...line(p, size, units), baseCost: cents(dozen / 12) }));
  const sell = (items: object[], discount = 0) =>
    orders.createCounterSale(storeId, counterSaleSchema.parse({ items, paymentMethod: 'cash', discount }), user);
  const move = (p: ProductDto, size: string, reason: string, quantity: number) =>
    inventory.record(storeId, stockMovementInputSchema.parse({ productId: p.id, variantId: variant(p, size), reason, quantity, note: 'x' }), user);
  const status = (o: OrderDto, to: string) =>
    orders.setStatus(storeId, o.id, orderStatusInputSchema.parse({ status: to, version: o.version, ...(to === 'paid' ? { paymentMethod: 'cash' } : {}) }), user);
  const results = async (id = lot.id) => {
    const r = (await purchases.get(storeId, id)).results;
    if (!r) throw new Error('sin resultados');
    return r;
  };

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config);
    purchases = new PurchasesService(tenants, config);
    orders = new OrdersService(tenants, rates, config, designs);
    inventory = new InventoryService(tenants);
    reports = new ReportsService(tenants);
    const product = (name: string, price: number, variants: object[]) =>
      products.create(storeId, productInputSchema.parse({ name, price, status: 'active', optionNames: ['Color', 'Talla'], variants }), user);
    phoenix = await product('Immortal phoenix', 320, sizes(PHOENIX));
    omnimon = await product('Omnimon2', 314, sizes(OMNIMON));
    lot = await purchases.create(
      storeId,
      purchaseInputSchema.parse({
        purchasedOn: '2026-12-22',
        items: [...lines(phoenix, PHOENIX), ...lines(omnimon, OMNIMON)],
        baseTotal: 5300,
        costs: [
          { concept: 'Estampado DTF', amount: 10, perUnit: true },
          { concept: 'Planchado', amount: 10, perUnit: true },
          { concept: 'Transporte', amount: 30, perUnit: false },
        ],
      }),
      user,
    );
  }, 60_000);

  afterAll(() => store?.close());

  it('el costo del lote: 5.300 de prendas por docena + 20 por prenda + 30 de transporte', async () => {
    expect(lot).toMatchObject({ units: 115, total: 7630, sharedPerUnit: 20.26 });
    // Por talla: docena / 12 + 20,26.
    expect(lot.items.map((i) => i.unitCost)).toEqual([50.26, 51.09, 51.93, 78.59, 82.76, 84.43, 85.26]);
    expect(await results()).toMatchObject({ sold: 0, lost: 0, remaining: 115, remainingCost: 7630, revenue: 0, profit: 0 });
  });

  it('primero sale el stock que ya había; la ganancia del lote empieza después', async () => {
    // 4 M sin costo + 1 M del lote, con Bs 100 de descuento: 1.600 − 100 = 300 por prenda.
    await sell([line(phoenix, 'M', 5)], 100);
    expect(await results()).toMatchObject({ sold: 1, remaining: 114, revenue: 300, soldCost: 51.09, profit: 248.91 });
  });

  it('un pedido sin pagar solo aparta; al pagarse cuenta y al cancelarse vuelve al lote', async () => {
    const make = () => orders.create(storeId, orderInputSchema.parse({ customerName: 'Ana', items: [line(omnimon, 'M', 2)] }), user);
    const paid = await make();
    expect(await results()).toMatchObject({ sold: 1, reserved: 2, remaining: 112, profit: 248.91 });
    await status(paid, 'paid');
    // 2 × (314 − 82,76) = 462,48.
    expect(await results()).toMatchObject({ sold: 3, reserved: 0, revenue: 928, soldCost: 216.61, profit: 711.39 });
    const gone = await make();
    await status(gone, 'cancelled');
    expect(await results()).toMatchObject({ sold: 3, reserved: 0, remaining: 112, profit: 711.39 });
  });

  it('la merma es pérdida del lote, no resta de la ganancia de lo vendido', async () => {
    await move(omnimon, 'XL', 'loss', 1);
    expect(await results()).toMatchObject({ sold: 3, lost: 1, lostCost: 85.26, remaining: 111, profit: 711.39 });
  });

  it('Reportes da la misma ganancia que el lote y avisa de lo vendido sin costo', async () => {
    const today = todayInLaPaz();
    const { profit } = await reports.sales(storeId, today, today);
    expect(profit).toMatchObject({ revenue: 928, cost: 216.61, profit: 711.39, costedUnits: 3, uncostedUnits: 4, uncostedRevenue: 1200 });
  });

  it('con ventas al azar da lo mismo que seguir cada prenda una por una', async () => {
    // Segundo cálculo, escrito de otra forma: cada prenda es un objeto con su costo.
    // Otra secuencia: SEED=7 npx vitest run src/inventory/lot-profit.int.spec.ts
    let seed = Number(process.env['SEED'] ?? 20261222);
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    type Unit = { seq: number; cost: number | null };
    const mug = await products.create(storeId, productInputSchema.parse({ name: 'Taza', price: 45, status: 'active', stock: 3 }), user);
    const shelf: Unit[] = [1, 2, 3].map((seq) => ({ seq, cost: null }));
    const lots: PurchaseDto[] = [];
    for (const [quantity, total] of [[14, 255], [9, 100]] as const) {
      const p = await purchases.create(
        storeId,
        purchaseInputSchema.parse({ purchasedOn: '2026-12-22', items: [{ productId: mug.id, quantity, baseCost: cents(total / quantity) }], baseTotal: total }),
        user,
      );
      lots.push(p);
      for (let i = 0; i < quantity; i++) shelf.push({ seq: shelf.length + 1, cost: total / quantity });
    }
    const open: { order: OrderDto; units: Unit[] }[] = [];
    let revenue = 0;
    let cost = 0;
    let sold = 0;
    let lostCost = 0;
    let wrong = 0;
    for (let step = 0; step < 60; step++) {
      const quantity = Math.min(1 + random(3), shelf.length);
      const action = random(5);
      if (action === 0 && open.length) {
        // Se cancela un pedido: sus prendas vuelven a su sitio.
        const [{ order, units }] = open.splice(random(open.length), 1);
        await status(order, 'cancelled');
        shelf.push(...units);
        shelf.sort((a, b) => a.seq - b.seq);
      } else if (action === 1 && open.length) {
        const [{ order, units }] = open.splice(random(open.length), 1);
        await status(order, 'paid');
        const costed = units.filter((u) => u.cost !== null);
        sold += costed.length;
        revenue += (costed.length * order.total) / units.length;
        cost += costed.reduce((n, u) => n + (u.cost ?? 0), 0);
      } else if (action === 2 && open.length) {
        // Editar un pedido que espera el pago devuelve todo y vuelve a tomar lo más antiguo.
        const entry = open[random(open.length)];
        entry.order = await orders.update(
          storeId,
          entry.order.id,
          orderUpdateSchema.parse({ customerName: 'Ana', version: entry.order.version, items: [{ productId: mug.id, quantity: 1 }] }),
          user,
        );
        shelf.push(...entry.units);
        shelf.sort((a, b) => a.seq - b.seq);
        entry.units = shelf.splice(0, 1);
      } else if (action === 3 && shelf.length > 12) {
        await inventory.record(storeId, stockMovementInputSchema.parse({ productId: mug.id, reason: 'loss', quantity: 1, note: 'Rota' }), user);
        lostCost += shelf.shift()?.cost ?? 0;
      } else if (quantity > 0) {
        const discount = random(20);
        const order = await orders.create(
          storeId,
          orderInputSchema.parse({ customerName: 'Ana', items: [{ productId: mug.id, quantity }], discount }),
          user,
        );
        open.push({ order, units: shelf.splice(0, quantity) });
      }
      const done = (await Promise.all(lots.map((p) => results(p.id)))).reduce((a, b) => ({
        ...a,
        sold: a.sold + b.sold,
        revenue: a.revenue + b.revenue,
        soldCost: a.soldCost + b.soldCost,
        lostCost: a.lostCost + b.lostCost,
        remaining: a.remaining + b.remaining,
      }));
      const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
      const same =
        done.sold === sold &&
        near(done.revenue, revenue) &&
        near(done.soldCost, cost) &&
        near(done.lostCost, lostCost) &&
        done.remaining === shelf.filter((u) => u.cost !== null).length;
      if (!same) wrong++;
    }
    expect(sold).toBeGreaterThan(5);
    expect(wrong).toBe(0);
    // Ni un centavo sin explicar: vendido + apartado + perdido + lo que queda = lo invertido.
    for (const p of lots) {
      const r = await results(p.id);
      if (!r.reserved) expect(cents(r.soldCost + r.lostCost + r.remainingCost)).toBeCloseTo(p.total, 1);
    }
  }, 60_000);

  it('vender el lote entero da exactamente lo cobrado menos lo invertido', async () => {
    const pin = await products.create(storeId, productInputSchema.parse({ name: 'Pin', price: 25, status: 'active' }), user);
    const p = await purchases.create(
      storeId,
      purchaseInputSchema.parse({ purchasedOn: '2026-12-22', items: [{ productId: pin.id, quantity: 14, baseCost: 18.21 }], baseTotal: 255 }),
      user,
    );
    await sell([{ productId: pin.id, quantity: 10 }]);
    await sell([{ productId: pin.id, quantity: 4 }]);
    // 14 × 25 − 255 = 95. Con el costo redondeado por unidad saldrían 95,06.
    expect(await results(p.id)).toMatchObject({ sold: 14, revenue: 350, soldCost: 255, profit: 95 });
  });

  it('quitar tallas del producto no mezcla sus costos ni deja prendas fantasma', async () => {
    const before = await results();
    const current = await products.get(storeId, omnimon.id);
    // Fuera M (quedan 8 del lote, a 82,76) y XL (4, a 85,26).
    await products.update(
      storeId,
      omnimon.id,
      productInputSchema.parse({
        name: current.name,
        price: current.price,
        status: 'active',
        optionNames: current.optionNames,
        variants: current.variants
          .filter((v) => ['S', 'L'].includes(v.optionValues[1]))
          .map((v) => ({ optionValues: v.optionValues, price: v.price, stock: v.stock, stockBase: v.stock })),
      }),
      user,
    );
    const after = await results();
    // Lo ya vendido no cambia; las 12 prendas quitadas dejan de estar en stock y cuentan como perdidas.
    expect(after).toMatchObject({ sold: before.sold, revenue: before.revenue, soldCost: before.soldCost, profit: before.profit });
    expect(after.lost).toBe(before.lost + 12);
    expect(after.lostCost).toBeCloseTo(before.lostCost + 8 * 82.76 + 4 * 85.26, 1);
    expect(after.remaining).toBe(before.remaining - 12);
  });
});
