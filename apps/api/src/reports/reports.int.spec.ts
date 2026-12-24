import {
  orderInputSchema,
  orderStatusInputSchema,
  productInputSchema,
  type OrderDto,
  type OrderInput,
  type PaymentMethod,
} from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { DesignFilesService } from '../orders/design-files.service';
import { OrdersService } from '../orders/orders.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { todayInLaPaz } from '../common/today';
import { ReportsService, addDays, periods } from './reports.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => p } as AppConfig;
const rates = {
  usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }),
} as unknown as ExchangeRateService;

describe('fechas de los reportes', () => {
  it('calcula el día de La Paz y los tramos', () => {
    // 02:00 UTC del 5 = 22:00 del 4 en La Paz.
    expect(todayInLaPaz(new Date('2026-12-05T02:00:00Z'))).toBe('2026-12-04');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(periods('2026-11-29', '2026-12-02', 'day')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(periods('2026-11-15', '2027-01-03', 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
  });
});

describe('reportes de ventas (Postgres en memoria)', () => {
  let store: TestStore;
  let orders: OrdersService;
  let reports: ReportsService;
  const storeId = 'store-test';
  const today = todayInLaPaz();

  async function sell(input: Partial<OrderInput>, pay?: PaymentMethod): Promise<OrderDto> {
    const order = await orders.create(storeId, orderInputSchema.parse(input), user);
    if (!pay) return order;
    return orders.setStatus(
      storeId,
      order.id,
      orderStatusInputSchema.parse({ status: 'paid', version: order.version, paymentMethod: pay }),
      user,
    );
  }

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    const products = new ProductsService(tenants, config);
    orders = new OrdersService(tenants, rates, config, { withUrls: async () => [] } as unknown as DesignFilesService);
    reports = new ReportsService(tenants);

    const polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Ñandú',
        price: 120,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['S'], stock: 5 },
          { optionValues: ['M'], stock: 2, price: 130 },
        ],
      }),
    );
    const gorra = await products.create(
      storeId,
      productInputSchema.parse({ name: 'Gorra', price: 50, stock: 10, status: 'active' }),
    );
    await products.create(storeId, productInputSchema.parse({ name: 'Llavero', price: 15, stock: 1, status: 'active' }));
    const taza = await products.create(
      storeId,
      productInputSchema.parse({ name: 'Taza', price: 45, madeToOrder: true, status: 'active' }),
    );

    // Ana ya compró hace 40 días…
    const old = await sell({ customerName: 'Ana', customerEmail: 'ana@x.bo', items: [{ productId: gorra.id, quantity: 1 }] }, 'cash');
    await store.tenant.db
      .updateTable('orders')
      .set({ paidAt: new Date(Date.now() - 40 * 86_400_000) })
      .where('id', '=', old.id)
      .execute();
    // …y vuelve hoy; Luis compra por primera vez.
    await sell(
      {
        customerName: 'Ana',
        customerEmail: 'ana@x.bo',
        deliveryType: 'delivery',
        deliveryCity: ' la paz ',
        deliveryAddress: 'Calle 1',
        deliveryCost: 20,
        items: [{ productId: polera.id, variantId: polera.variants[0].id, quantity: 2 }],
      },
      'qr',
    );
    await sell(
      {
        customerName: 'Luis',
        deliveryType: 'delivery',
        deliveryCity: 'La Paz',
        deliveryAddress: 'Calle 2',
        items: [{ productId: polera.id, variantId: polera.variants[1].id, quantity: 1 }],
      },
      'cash',
    );
    // Pagado y luego cancelado: no cuenta. Pendiente de pago: tampoco.
    const cancelled = await sell({ customerName: 'Eva', items: [{ productId: gorra.id, quantity: 2 }] }, 'qr');
    await orders.setStatus(
      storeId,
      cancelled.id,
      orderStatusInputSchema.parse({ status: 'cancelled', version: cancelled.version }),
      user,
    );
    await sell({ customerName: 'Leo', items: [{ productId: taza.id, quantity: 1 }] });
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  it('cuenta solo lo pagado, por el día del pago', async () => {
    const r = await reports.sales(storeId, today, today);
    expect(r.totals).toEqual({ orders: 2, revenue: 390, units: 3, averageOrder: 195, returns: { count: 0, amount: 0 } });
    expect(r.previous).toEqual({ orders: 0, revenue: 0, units: 0, averageOrder: 0, returns: { count: 0, amount: 0 } });
    expect(r.previousTo).toBe(addDays(today, -1));
    expect(r.series).toEqual([{ period: today, orders: 2, revenue: 390 }]);
    expect(r.topProducts).toEqual([
      expect.objectContaining({ name: 'Polera Ñandú', units: 3, revenue: 370 }),
    ]);
    expect(r.byCity).toEqual([{ key: 'La Paz', orders: 2, revenue: 390 }]);
    expect(r.byPayment).toEqual([
      { key: 'qr', orders: 1, revenue: 260 },
      { key: 'cash', orders: 1, revenue: 130 },
    ]);
    expect(r.byChannel).toEqual([{ key: 'admin', orders: 2, revenue: 390 }]);
    expect(r.byDelivery).toEqual([{ key: 'Envío', orders: 2, revenue: 390 }]);
    expect(r.customers).toEqual({ new: 1, returning: 1 });
  });

  it('agrupa por día o por mes según el largo del periodo', async () => {
    const month = await reports.sales(storeId, addDays(today, -59), today);
    expect(month.granularity).toBe('day');
    expect(month.series).toHaveLength(60);
    expect(month.totals.orders).toBe(3);
    // Ana compró por primera vez dentro del periodo: es nueva.
    expect(month.customers).toEqual({ new: 2, returning: 0 });
    expect(month.byDelivery.map((d) => d.key)).toEqual(['Envío', 'Recojo en tienda']);

    const long = await reports.sales(storeId, addDays(today, -119), today);
    expect(long.granularity).toBe('month');
    expect(long.series.reduce((sum, p) => sum + p.revenue, 0)).toBe(440);
  });

  it('descarga los pedidos pagados en CSV', async () => {
    const csv = await reports.salesCsv(storeId, today, today);
    const lines = csv.trim().split('\r\n');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe('Pedido;Pagado;Estado;Canal;Cliente;Teléfono;Entrega;Ciudad;Pago;Subtotal;Envío;Descuento;Total');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain('Luis');
    expect(lines[2]).toContain('Efectivo');
    expect(lines[2]).toMatch(/;130\.00$/);
  });

  it('Inicio: pendientes, stock bajo, últimos pedidos y ventas solo para el dueño', async () => {
    const home = await reports.home(storeId, true);
    expect(home.attention).toEqual({ toReview: 0, toPrepare: 3, toDeliver: 0, expiringSoon: 0 });
    expect(home.lowStock.map((i) => [i.name, i.variantLabel, i.stock])).toEqual([
      ['Llavero', null, 1],
      ['Polera Ñandú', 'M', 1],
      ['Polera Ñandú', 'S', 3],
    ]);
    expect(home.lowStockTotal).toBe(3);
    expect(home.recentOrders.map((o) => o.customerName)).toEqual(['Leo', 'Eva', 'Luis', 'Ana', 'Ana']);
    expect(home.setup).toEqual({ hasPublishedProducts: true, hasDeliveryMethods: false, hasPaymentQr: false });
    expect(home.sales?.today).toEqual({ orders: 2, revenue: 390, units: 3, averageOrder: 195, returns: { count: 0, amount: 0 } });
    expect(home.sales?.days).toHaveLength(7);

    const staff = await reports.home(storeId, false);
    expect(staff.sales).toBeNull();
  });

  it('día a día: ventas por canal, pedidos nuevos y cancelados', async () => {
    const r = await reports.daily(storeId, addDays(today, -2), today);
    expect(r.days.map((d) => d.day)).toEqual([today, addDays(today, -1), addDays(today, -2)]);
    expect(r.days[0]).toEqual({
      day: today,
      revenue: 390,
      sales: 2,
      newOrders: 5,
      delivered: 0,
      cancelled: 1,
      byChannel: [{ channel: 'admin', revenue: 390, sales: 2 }],
    });
    expect(r.days[1]).toMatchObject({ revenue: 0, newOrders: 0 });
    expect(r.channels).toEqual(['admin']);

    const csv = (await reports.dailyCsv(storeId, today, today)).replace('\uFEFF', '').trim().split('\r\n');
    expect(csv[0]).toBe('Día;Ventas (Bs);Pedidos pagados;Desde el admin (Bs);Pedidos nuevos;Entregados;Cancelados');
    expect(csv[1]).toBe(`${today};390.00;2;390.00;5;0;1`);
  });

  it('bitácora del día: quién, qué y por dónde, lo más reciente primero', async () => {
    const { summary, items } = await reports.activity(storeId, today);
    expect(summary.sales).toBe(2);
    const orderItems = items.filter((i) => i.kind === 'order');
    // 5 pedidos creados, 4 pagados y 1 cancelado.
    expect(orderItems).toHaveLength(10);
    expect(orderItems.every((i) => i.origin === 'admin' && i.actorEmail === user.email)).toBe(true);
    expect(orderItems[0]).toMatchObject({ subject: 'Leo', text: 'Pedido registrado en el admin' });
    expect(items.some((i) => i.text.startsWith('Pasó a «Cancelado»'))).toBe(true);
    const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
    expect(items.map((i) => i.at)).toEqual(sorted.map((i) => i.at));
    expect(items.filter((i) => i.kind === 'stock').every((i) => i.orderId === null)).toBe(true);
  });

  it('avisa de los pedidos online que vencen pronto', async () => {
    const pending = await store.tenant.db.selectFrom('orders').select('id').where('customerName', '=', 'Leo').executeTakeFirstOrThrow();
    await store.tenant.db
      .updateTable('orders')
      .set({ channel: 'online', createdAt: new Date(Date.now() - 20 * 3_600_000) })
      .where('id', '=', pending.id)
      .execute();
    expect((await reports.home(storeId, false)).attention.expiringSoon).toBe(1);
  });
});
