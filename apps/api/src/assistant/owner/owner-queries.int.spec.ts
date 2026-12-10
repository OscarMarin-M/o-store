import type { ExecutionContext } from '@nestjs/common';
import { orderInputSchema, orderStatusInputSchema, productInputSchema } from '@o-stores/contracts';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../../auth/auth.types';
import type { ExchangeRateService } from '../../catalog/exchange-rate.service';
import { ProductsService } from '../../catalog/products.service';
import type { TenantDbService } from '../../catalog/tenant-db.service';
import type { AppConfig } from '../../config/app-config';
import type { SupabaseAdmin } from '../../database/database.module';
import type { DatabaseService } from '../../database/database.service';
import type { DesignFilesService } from '../../orders/design-files.service';
import { OrdersService } from '../../orders/orders.service';
import { ReportsService, todayInLaPaz } from '../../reports/reports.service';
import { createTestDb, createTestStore, type TestStore } from '../../testing/pglite';
import type { AssistantClaims } from '../assistant-pass';
import { OwnerPassGuard } from './owner-integrations.controller';
import { OwnerQueriesService, periodRange } from './owner-queries.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => p } as AppConfig;
const rates = {
  usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }),
} as unknown as ExchangeRateService;

describe('periodos de ventas del dueño', () => {
  it('calcula los días de cada periodo', () => {
    expect(periodRange('today', '2026-12-09')).toEqual({ from: '2026-12-09', to: '2026-12-09' });
    expect(periodRange('yesterday', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    expect(periodRange('last7', '2026-12-09')).toEqual({ from: '2026-12-03', to: '2026-12-09' });
    expect(periodRange('this_month', '2026-12-09')).toEqual({ from: '2026-12-01', to: '2026-12-09' });
    expect(periodRange('last_month', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('last_month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('consultas del dueño (Postgres en memoria)', () => {
  let store: TestStore;
  let owner: OwnerQueriesService;
  const storeId = 'store-test';

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    const products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    const orders = new OrdersService(tenants, rates, config, { withUrls: async () => [] } as unknown as DesignFilesService);
    owner = new OwnerQueriesService(new ReportsService(tenants), orders, tenants);

    const polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Ñandú',
        price: 120,
        status: 'active',
        optionNames: ['Talla'],
        variants: [{ optionValues: ['S'], stock: 5 }, { optionValues: ['M'], stock: 2 }],
      }),
    );
    const sold = await orders.create(
      storeId,
      orderInputSchema.parse({
        customerName: 'Ana Quispe',
        customerPhone: '71234567',
        deliveryType: 'pickup',
        items: [{ productId: polera.id, variantId: polera.variants[0]?.id, quantity: 2 }],
      }),
      user,
    );
    await orders.setStatus(storeId, sold.id, orderStatusInputSchema.parse({ status: 'paid', version: sold.version, paymentMethod: 'qr' }), user);
    await orders.create(
      storeId,
      orderInputSchema.parse({
        customerName: 'Luis Mamani',
        deliveryType: 'pickup',
        items: [{ productId: polera.id, variantId: polera.variants[1]?.id, quantity: 1 }],
      }),
      user,
    );
  });

  afterAll(() => store.close());

  it('suma las ventas pagadas de hoy, con producto y forma de pago', async () => {
    const sales = await owner.sales(storeId, 'today');
    expect(sales.from).toBe(todayInLaPaz());
    expect(sales.periodText).toBe('Hoy');
    expect(sales.totals).toMatchObject({ revenue: 240, orders: 1, units: 2 });
    expect(sales.topProducts[0]).toMatchObject({ name: 'Polera Ñandú', units: 2 });
    expect(sales.byPayment).toEqual([{ label: 'QR', orders: 1, revenue: 240 }]);
  });

  it('da el detalle de un pedido por su número, en palabras', async () => {
    const order = await owner.order(storeId, 1);
    expect(order).toMatchObject({ code: '#0001', statusText: 'Pagado', customerName: 'Ana Quispe', total: 240, paymentText: 'QR' });
    expect(order.items).toEqual([{ name: 'Polera Ñandú, S', quantity: 2, lineTotal: 240, madeToOrder: false }]);
    expect(order.history[0]?.text).toContain('Pagado');
    await expect(owner.order(storeId, 99)).rejects.toThrow('#0099');
  });

  it('lista los pedidos por vista y busca por nombre', async () => {
    const collect = await owner.orderList(storeId, 'to_collect', '');
    expect(collect).toMatchObject({ viewText: 'Esperan el pago', total: 1 });
    expect(collect.items[0]).toMatchObject({ code: '#0002', customerName: 'Luis Mamani' });
    expect((await owner.orderList(storeId, 'all', 'ana')).items.map((o) => o.code)).toEqual(['#0001']);
  });

  it('muestra el stock exacto (ya descontadas las ventas) y el resumen', async () => {
    const stock = await owner.stock(storeId, 'ñandu');
    expect(stock.map((s) => [s.name, s.stock])).toEqual([
      ['Polera Ñandú, S', 3],
      ['Polera Ñandú, M', 1],
    ]);
    const overview = await owner.overview(storeId);
    expect(overview.today.revenue).toBe(240);
    expect(overview.attention.toPrepare).toBe(1);
    expect(overview.lowStock.map((i) => i.name)).toEqual(expect.arrayContaining(['Polera Ñandú, M']));
  });
});

describe('guardia de las consultas del dueño', () => {
  const STORE = '22222222-2222-4222-8222-222222222222';
  const OWNER = '33333333-3333-4333-8333-333333333333';
  const STAFF = '44444444-4444-4444-8444-444444444444';
  const OTHER_STORE = '55555555-5555-4555-8555-555555555555';
  let db: Kysely<never>;
  let guard: OwnerPassGuard;

  beforeAll(async () => {
    db = await createTestDb(`
      create schema platform;
      create table platform.stores (id uuid primary key, name text, enabled boolean, features text[]);
      create table platform.memberships (user_id uuid, store_id uuid, role text);
      insert into platform.stores values ('${STORE}', 'O-store', true, '{assistant,assistant_owner}');
      insert into platform.stores values ('${OTHER_STORE}', 'Otra', true, '{assistant,assistant_owner}');
      insert into platform.memberships values ('${OWNER}', '${STORE}', 'store_owner');
      insert into platform.memberships values ('${STAFF}', '${STORE}', 'store_staff');
      insert into platform.memberships values ('${STAFF}', '${OTHER_STORE}', 'store_owner');
    `);
    guard = new OwnerPassGuard({ db } as unknown as DatabaseService);
  });

  const ctx = (pass: Partial<AssistantClaims> | undefined) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ assistantPass: pass ? { storeId: STORE, typ: 'owner', userId: OWNER, ...pass } : undefined, params: {} }) }),
    }) as unknown as ExecutionContext;

  it('deja pasar al dueño con un pase «owner»', async () => {
    await expect(guard.canActivate(ctx({}))).resolves.toBe(true);
  });

  it('rechaza otros pases, al personal y a dueños de otra tienda', async () => {
    await expect(guard.canActivate(ctx(undefined))).rejects.toThrow();
    await expect(guard.canActivate(ctx({ typ: null }))).rejects.toThrow('no sirve');
    await expect(guard.canActivate(ctx({ userId: null }))).rejects.toThrow('no sirve');
    // Dueño de OTRA tienda y personal de esta: no.
    await expect(guard.canActivate(ctx({ userId: STAFF }))).rejects.toThrow('ya no es dueña');
  });

  it('se corta al apagar la opción o deshabilitar la tienda', async () => {
    await db.updateTable('platform.stores' as never).set({ features: ['assistant'] } as never).execute();
    await expect(guard.canActivate(ctx({}))).rejects.toThrow('no está activado');
    await db.updateTable('platform.stores' as never).set({ features: ['assistant', 'assistant_owner'], enabled: false } as never).execute();
    await expect(guard.canActivate(ctx({}))).rejects.toThrow('deshabilitada');
  });
});
