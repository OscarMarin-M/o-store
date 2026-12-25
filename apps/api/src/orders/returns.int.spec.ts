import {
  counterSaleSchema,
  customerListQuerySchema,
  differenceText,
  orderInputSchema,
  orderReturnInputSchema,
  orderStatusInputSchema,
  productInputSchema,
  purchaseInputSchema,
  returnValueCents,
  stockMovementListQuerySchema,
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
import { CustomersService } from '../customers/customers.service';
import { InventoryService } from '../inventory/inventory.service';
import { PurchasesService } from '../inventory/purchases.service';
import { todayInLaPaz } from '../common/today';
import { ReportsService } from '../reports/reports.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import type { DesignFilesService } from './design-files.service';
import { OrdersService } from './orders.service';
import { ReturnsService } from './returns.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => p } as AppConfig;
const rates = { usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }) } as unknown as ExchangeRateService;
const storeId = 'store-test';
const today = todayInLaPaz();

describe('valor de lo que se devuelve', () => {
  it('reparte el descuento y, devolviendo de una en una, suma justo lo que se pagó', () => {
    // 3 a Bs 33,33 con Bs 10 de descuento: pagó 89,99.
    const line = { unitPrice: 33.33, paidShare: (99.99 - 10) / 99.99 };
    const one = [0, 1, 2].map((returned) => returnValueCents({ ...line, returned }, 1));
    expect(one.reduce((a, b) => a + b, 0)).toBe(8999);
    expect(returnValueCents({ ...line, returned: 0 }, 3)).toBe(8999);
  });

  it('dice quién le paga a quién', () => {
    const money = (n: number) => `Bs ${n}`;
    expect(differenceText(10, money)).toBe('El cliente pagó Bs 10');
    expect(differenceText(-90, money)).toBe('Se le devolvieron Bs 90');
    expect(differenceText(0, money)).toBe('Cambio sin diferencia');
  });
});

describe('cambios y devoluciones (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let orders: OrdersService;
  let returns: ReturnsService;
  let purchases: PurchasesService;
  let inventory: InventoryService;
  let reports: ReportsService;
  let customers: CustomersService;
  let polera: ProductDto;
  let lot: PurchaseDto;
  let sale: OrderDto;

  const variant = (size: string) => polera.variants.find((v) => v.optionValues[0] === size)?.id ?? null;
  const item = (size: string, quantity: number) => ({ productId: polera.id, variantId: variant(size), quantity });
  const stock = async (size: string) => (await products.get(storeId, polera.id)).variants.find((v) => v.optionValues[0] === size)?.stock;
  const register = (order: OrderDto, input: object) =>
    returns.create(storeId, order.id, orderReturnInputSchema.parse({ version: order.version, ...input }), user);
  const lineOf = async (order: OrderDto, size: string) => {
    const line = (await returns.options(storeId, order.id)).lines.find((l) => l.variantLabel === size);
    if (!line) throw new Error(`sin línea ${size}`);
    return line;
  };
  const lotResults = async () => (await purchases.get(storeId, lot.id)).results;
  const fields = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (e: { getResponse?: () => { fields?: Record<string, string> } }) => e.getResponse?.().fields ?? String(e),
    );

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config);
    orders = new OrdersService(tenants, rates, config, { withUrls: async () => [] } as unknown as DesignFilesService);
    returns = new ReturnsService(tenants, orders, config);
    purchases = new PurchasesService(tenants, config);
    inventory = new InventoryService(tenants);
    reports = new ReportsService(tenants);
    customers = new CustomersService(tenants);
    polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Kitsune',
        price: 100,
        status: 'active',
        optionNames: ['Talla'],
        variants: ['S', 'M', 'L'].map((s) => ({ optionValues: [s], stock: 0 })),
      }),
      user,
    );
    // M cuesta 40 y L cuesta 45; después llega otro lote de M a 60.
    lot = await purchases.create(
      storeId,
      purchaseInputSchema.parse({ purchasedOn: today, items: [{ ...item('M', 3), baseCost: 40 }, { ...item('L', 5), baseCost: 45 }], costs: [] }),
      user,
    );
    await purchases.create(storeId, purchaseInputSchema.parse({ purchasedOn: today, items: [{ ...item('M', 4), baseCost: 60 }], costs: [] }), user);
    // 3 M a Bs 100 con Bs 30 de descuento: pagó 90 por cada una. Se lleva las 3 de 40.
    sale = await orders.createCounterSale(
      storeId,
      counterSaleSchema.parse({ items: [item('M', 3)], discount: 30, paymentMethod: 'cash', customerName: 'Ana', customerPhone: '71234567' }),
      user,
    );
  });
  afterAll(() => store.close());

  it('cambia una M por una L: el stock se mueve y el cliente paga la diferencia', async () => {
    const line = await lineOf(sale, 'M');
    expect(line).toMatchObject({ quantity: 3, returned: 0, unitPrice: 100, paidShare: 0.9 });
    const input = { returned: [{ lineId: line.lineId, quantity: 1, condition: 'restock' }], taken: [item('L', 1)] };
    // Vale 90 y la L cuesta 100: falta decir cómo paga los 10.
    expect(await fields(register(sale, input))).toEqual({ paymentMethod: 'Elige cómo paga la diferencia' });
    expect([await stock('M'), await stock('L')], 'sin guardar no se mueve nada').toEqual([4, 5]);

    const after = await register(sale, { ...input, paymentMethod: 'qr', note: 'Le quedaba chica' });
    expect(after).toMatchObject({ status: 'delivered', total: 270, version: sale.version + 1 });
    expect(after.returns).toMatchObject([
      { returnedTotal: 90, takenTotal: 100, difference: 10, paymentMethod: 'qr', items: [{ kind: 'returned', condition: 'restock' }, { kind: 'taken', variantLabel: 'L' }] },
    ]);
    expect(after.events.at(-1)).toMatchObject({ type: 'return' });
    expect(after.events.at(-1)?.message).toMatch(/^Devolvió 1 × Polera Kitsune \(M\)\. Se llevó 1 × Polera Kitsune \(L\)\. El cliente pagó .*10.* \(QR\)\. Le quedaba chica$/);
    expect([await stock('M'), await stock('L')]).toEqual([5, 4]);
    // Doble clic: la segunda llega con la versión vieja.
    expect(await fields(register(sale, { ...input, paymentMethod: 'qr' }))).toContain('Otra persona cambió este pedido');
    sale = after;
  });

  it('cuenta ese día: ingresos, forma de pago, unidades y ganancia con el costo de cada prenda', async () => {
    const r = await reports.sales(storeId, today, today);
    expect(r.totals).toEqual({ orders: 1, revenue: 280, units: 3, averageOrder: 270, returns: { count: 1, amount: 10 } });
    expect(r.series).toEqual([{ period: today, orders: 1, revenue: 280 }]);
    expect(r.byPayment).toEqual([{ key: 'cash', orders: 1, revenue: 270 }, { key: 'qr', orders: 0, revenue: 10 }]);
    expect(r.byChannel).toEqual([{ key: 'counter', orders: 1, revenue: 280 }]);
    // Quedan vendidas 2 M (90 − 40) y 1 L (100 − 45).
    expect(r.profit).toMatchObject({ revenue: 280, cost: 125, profit: 155, costedUnits: 3, uncostedUnits: 0 });
    expect(await lotResults()).toMatchObject({ sold: 3, lost: 0, remaining: 5, revenue: 280, soldCost: 125, profit: 155 });
    const csv = await reports.salesCsv(storeId, today, today);
    expect(csv).toMatch(/;Cambio o devolución;Mostrador;Ana;71234567;;;QR;10\.00;0\.00;0\.00;10\.00/);
    const day = await reports.activity(storeId, today);
    expect(day.summary.revenue).toBe(280);
    expect(day.items[0].text).toContain('Devolvió 1 × Polera Kitsune (M)');
  });

  it('lo que vuelve dañado no entra al stock: es merma de su propio lote, no del más antiguo', async () => {
    const line = await lineOf(sale, 'M');
    expect(line.returned).toBe(1);
    // La M devuelta antes se vende otra vez y la cola empieza en el lote de 60: la dañada debe perder 40.
    await orders.createCounterSale(storeId, counterSaleSchema.parse({ items: [item('M', 1)], paymentMethod: 'cash' }), user);
    const before = await stock('M');
    sale = await register(sale, { returned: [{ lineId: line.lineId, quantity: 1, condition: 'damaged' }], paymentMethod: 'cash' });
    expect(sale.returns.at(-1)).toMatchObject({ returnedTotal: 90, takenTotal: 0, difference: -90 });
    expect(sale.events.at(-1)?.message).toMatch(/\(dañada\)\. Se le devolvieron .*90.* \(Efectivo\)/);
    expect(await stock('M')).toBe(before);
    const moves = (await inventory.list(storeId, stockMovementListQuerySchema.parse({}))).items.slice(0, 2);
    expect(moves.map((m) => [m.reason, m.delta, m.orderNumber])).toEqual([['loss', -1, sale.number], ['return', 1, sale.number]]);
    expect(await lotResults()).toMatchObject({ sold: 3, lost: 1, lostCost: 40, remaining: 4, soldCost: 125, revenue: 290 });
    expect((await reports.sales(storeId, today, today)).totals).toMatchObject({ revenue: 290, returns: { count: 2, amount: -80 } });
  });

  it('no deja devolver más de lo que tiene, y lo que se llevó en un cambio también se devuelve', async () => {
    const m = await lineOf(sale, 'M');
    expect(await fields(register(sale, { returned: [{ lineId: m.lineId, quantity: 2, condition: 'restock' }], paymentMethod: 'cash' }))).toEqual({
      'returned.0': 'Solo le quedan 1 por devolver',
    });
    const l = await lineOf(sale, 'L');
    expect(l).toMatchObject({ quantity: 1, returned: 0, paidShare: 1 });
    // L por M: cuestan lo mismo, no hay nada que pagar.
    sale = await register(sale, { returned: [{ lineId: l.lineId, quantity: 1, condition: 'restock' }], taken: [item('M', 1)] });
    expect(sale.returns.at(-1)).toMatchObject({ difference: 0, paymentMethod: null });
    expect(await stock('L')).toBe(5);
    expect((await customers.list(storeId, customerListQuerySchema.parse({ q: 'ana' }))).items[0].totalSpent).toBe(190);
  });

  it('sin stock de lo que se lleva no se guarda nada', async () => {
    const m = await lineOf(sale, 'M');
    const before = await stock('M');
    expect(await fields(register(sale, { returned: [{ lineId: m.lineId, quantity: 1, condition: 'restock' }], taken: [item('S', 1)], paymentMethod: 'cash' }))).toEqual({
      'taken.0': 'Polera Kitsune (S) está agotado',
    });
    expect(await stock('M')).toBe(before);
    expect((await orders.get(storeId, sale.id)).returns).toHaveLength(3);
  });

  it('solo cuando el cliente ya lo tiene; una encomienda despachada queda entregada', async () => {
    const step = (o: OrderDto, status: string) =>
      orders.setStatus(storeId, o.id, orderStatusInputSchema.parse({ status, version: o.version, ...(status === 'paid' ? { paymentMethod: 'qr' } : {}) }), user);
    let order = await orders.create(
      storeId,
      orderInputSchema.parse({ customerName: 'Beto', deliveryType: 'delivery', deliveryAddress: 'Beto, CI 1', deliveryCarrier: 'Bolívar', items: [item('L', 1)] }),
      user,
    );
    await expect(returns.options(storeId, order.id)).rejects.toThrow('cuando el cliente ya tiene su pedido');
    order = await step(await step(order, 'paid'), 'shipped');
    const line = await lineOf(order, 'L');
    order = await register(order, { returned: [{ lineId: line.lineId, quantity: 1, condition: 'restock' }], paymentMethod: 'transfer' });
    expect(order.status).toBe('delivered');
    expect(order.returns[0].difference).toBe(-100);
  });
});
