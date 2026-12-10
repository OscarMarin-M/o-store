import type { BadRequestException } from '@nestjs/common';
import {
  counterSaleSchema,
  orderInputSchema,
  orderStatusInputSchema,
  orderUpdateSchema,
  productInputSchema,
  stockMovementInputSchema,
  stockMovementListQuerySchema,
  customerListQuerySchema,
  type ApiErrorBody,
  type ProductDto,
} from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import { CustomersService } from '../customers/customers.service';
import type { SupabaseAdmin } from '../database/database.module';
import type { DesignFilesService } from '../orders/design-files.service';
import { OrdersService } from '../orders/orders.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { InventoryService } from './inventory.service';

/*
 * Venta en mostrador y movimientos de stock contra un Postgres real (PGlite)
 * con las migraciones del repositorio.
 */

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const rates = {
  usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }),
} as unknown as ExchangeRateService;
const designs = { withUrls: async () => [] } as unknown as DesignFilesService;

function fieldsOf(error: unknown): Record<string, string> {
  return (((error as BadRequestException).getResponse() as ApiErrorBody).fields ?? {});
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Se esperaba un error');
}

describe('mostrador e inventario (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let orders: OrdersService;
  let inventory: InventoryService;
  let customers: CustomersService;
  let polera: ProductDto;
  let llavero: ProductDto;
  let taza: ProductDto;
  const storeId = 'store-test';
  const movements = (query: Record<string, unknown> = {}) => inventory.list(storeId, stockMovementListQuerySchema.parse(query));

  beforeAll(async () => {
    store = await createTestStore([]);
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    orders = new OrdersService(tenants, rates, config, designs);
    inventory = new InventoryService(tenants);
    customers = new CustomersService(tenants);
    polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Cóndor',
        price: 120,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['S'], stock: 2 },
          { optionValues: ['M'], stock: 5 },
        ],
      }),
      user,
    );
    llavero = await products.create(storeId, productInputSchema.parse({ name: 'Llavero', price: 15, stock: 10, status: 'active' }), user);
    taza = await products.create(storeId, productInputSchema.parse({ name: 'Taza', price: 45, madeToOrder: true, status: 'active' }), user);
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  it('el stock inicial queda en el historial', async () => {
    const page = await movements({ productId: polera.id });
    expect(page.items.map((m) => [m.variantLabel, m.delta, m.stockAfter, m.reason, m.note])).toEqual(
      expect.arrayContaining([
        ['S', 2, 2, 'edit', 'Stock inicial'],
        ['M', 5, 5, 'edit', 'Stock inicial'],
      ]),
    );
    expect((await movements({ productId: taza.id })).total).toBe(0);
  });

  it('una venta de mostrador queda pagada y entregada, sin crear cliente', async () => {
    const sale = await orders.createCounterSale(
      storeId,
      counterSaleSchema.parse({
        paymentMethod: 'cash',
        discount: 5,
        items: [
          { productId: polera.id, variantId: polera.variants[1].id, quantity: 2 },
          { productId: llavero.id, quantity: 1 },
        ],
      }),
      user,
    );
    expect(sale).toMatchObject({
      channel: 'counter',
      status: 'delivered',
      paymentMethod: 'cash',
      customerName: 'Cliente de mostrador',
      customerId: null,
      subtotal: 255,
      total: 250,
    });
    expect(sale.paidAt).not.toBeNull();
    expect(sale.events.map((e) => e.toStatus)).toEqual(['pending_payment', 'paid', 'delivered']);
    expect((await products.get(storeId, polera.id)).variants[1].stock).toBe(3);

    const sold = await movements({ reason: 'sale' });
    expect(sold.items.map((m) => [m.productName, m.delta, m.stockAfter, m.orderNumber])).toEqual(
      expect.arrayContaining([
        ['Polera Cóndor', -2, 3, sale.number],
        ['Llavero', -1, 9, sale.number],
      ]),
    );
    expect((await customers.list(storeId, customerListQuerySchema.parse({}))).total).toBe(0);
  });

  it('con algo bajo pedido queda pagada para prepararla; con nombre crea el cliente', async () => {
    const sale = await orders.createCounterSale(
      storeId,
      counterSaleSchema.parse({ paymentMethod: 'qr', customerName: 'Rosa Mamani', items: [{ productId: taza.id, quantity: 1 }] }),
      user,
    );
    expect(sale).toMatchObject({ status: 'paid', customerName: 'Rosa Mamani' });
    expect(sale.customerId).not.toBeNull();
  });

  it('no vende sin stock ni con un descuento mayor que el subtotal', async () => {
    const short = await rejection(
      orders.createCounterSale(
        storeId,
        counterSaleSchema.parse({ paymentMethod: 'cash', items: [{ productId: polera.id, variantId: polera.variants[0].id, quantity: 3 }] }),
        user,
      ),
    );
    expect(fieldsOf(short)).toEqual({ 'items.0': 'Solo quedan 2 de Polera Cóndor (S)' });
    const discount = await rejection(
      orders.createCounterSale(storeId, counterSaleSchema.parse({ paymentMethod: 'cash', discount: 100, items: [{ productId: llavero.id, quantity: 1 }] }), user),
    );
    expect(fieldsOf(discount)).toEqual({ discount: 'El descuento no puede ser mayor que el subtotal' });
    expect(counterSaleSchema.safeParse({ items: [{ productId: llavero.id, quantity: 1 }] }).success).toBe(false);
  });

  it('cancelar y editar pedidos queda anotado', async () => {
    const order = await orders.create(
      storeId,
      orderInputSchema.parse({ customerName: 'Luis', items: [{ productId: llavero.id, quantity: 2 }] }),
      user,
    );
    const edited = await orders.update(
      storeId,
      order.id,
      orderUpdateSchema.parse({ customerName: 'Luis', version: order.version, items: [{ productId: llavero.id, quantity: 3 }] }),
      user,
    );
    await orders.setStatus(storeId, order.id, orderStatusInputSchema.parse({ status: 'cancelled', version: edited.version }), user);
    const mine = (await movements({ productId: llavero.id })).items.filter((m) => m.orderId === order.id);
    expect(mine.map((m) => [m.reason, m.delta]).reverse()).toEqual([
      ['sale', -2],
      ['order_edit', 2],
      ['order_edit', -3],
      ['cancel', 3],
    ]);
    expect((await products.get(storeId, llavero.id)).stock).toBe(9);
  });

  it('entrada, conteo y merma cambian el stock con su motivo', async () => {
    const s = polera.variants[0].id;
    const input = (v: Record<string, unknown>) => stockMovementInputSchema.parse({ productId: polera.id, variantId: s, ...v });
    expect(await inventory.record(storeId, input({ reason: 'restock', quantity: 10, note: 'Proveedor Juan' }), user)).toMatchObject({
      delta: 10,
      stockAfter: 12,
      reason: 'restock',
      note: 'Proveedor Juan',
      variantLabel: 'S',
      createdByEmail: 'dueno@tienda.bo',
    });
    expect(await inventory.record(storeId, input({ reason: 'count', quantity: 11 }), user)).toMatchObject({ delta: -1, stockAfter: 11 });
    expect(await inventory.record(storeId, input({ reason: 'loss', quantity: 1, note: 'Mancha' }), user)).toMatchObject({ delta: -1, stockAfter: 10 });
    expect((await products.get(storeId, polera.id)).variants[0].stock).toBe(10);

    expect(fieldsOf(await rejection(inventory.record(storeId, input({ reason: 'loss', quantity: 50 }), user)))).toEqual({ quantity: 'Solo hay 10 en stock' });
    expect(fieldsOf(await rejection(inventory.record(storeId, input({ reason: 'count', quantity: 10 }), user)))).toEqual({ quantity: 'El stock ya es 10' });
    expect(
      fieldsOf(await rejection(inventory.record(storeId, stockMovementInputSchema.parse({ productId: polera.id, reason: 'restock', quantity: 1 }), user))),
    ).toEqual({ variantId: 'Elige la variante' });
    expect(
      fieldsOf(await rejection(inventory.record(storeId, stockMovementInputSchema.parse({ productId: taza.id, reason: 'restock', quantity: 1 }), user))),
    ).toEqual({ productId: 'Este producto es bajo pedido: no lleva stock' });
    expect(stockMovementInputSchema.safeParse({ productId: polera.id, reason: 'restock', quantity: 0 }).success).toBe(false);
  });

  it('editar el stock en la ficha se anota como edición', async () => {
    await products.update(storeId, llavero.id, productInputSchema.parse({ name: 'Llavero', price: 15, stock: 20, status: 'active' }), user);
    const [last] = (await movements({ productId: llavero.id })).items;
    expect(last).toMatchObject({ reason: 'edit', delta: 11, stockAfter: 20, note: null });
  });

  it('busca y filtra el historial', async () => {
    expect((await movements({ q: 'condor' })).items.every((m) => m.productName === 'Polera Cóndor')).toBe(true);
    expect((await movements({ reason: 'loss' })).items).toHaveLength(1);
  });

  it('guardar la ficha no pisa el stock que cambió mientras se editaba', async () => {
    // Se abre la ficha con 20; mientras tanto entran 3 (o se vende algo).
    const llaveroInput = (v: Record<string, unknown>) => productInputSchema.parse({ name: 'Llavero', price: 15, status: 'active', ...v });
    await inventory.record(storeId, stockMovementInputSchema.parse({ productId: llavero.id, reason: 'restock', quantity: 3 }), user);
    // Sin tocar el stock: se conserva el de la base.
    await products.update(storeId, llavero.id, llaveroInput({ name: 'Llavero metálico', stock: 20, stockBase: 20 }), user);
    expect((await products.get(storeId, llavero.id)).stock).toBe(23);
    // Tocándolo con la base desfasada: 409 con el número actual.
    const conflict = await rejection(products.update(storeId, llavero.id, llaveroInput({ stock: 30, stockBase: 20 }), user));
    expect(fieldsOf(conflict).stock).toContain('ahora hay 23');
    // Con la base al día, manda lo escrito.
    await products.update(storeId, llavero.id, llaveroInput({ stock: 30, stockBase: 23 }), user);
    expect((await products.get(storeId, llavero.id)).stock).toBe(30);

    // Variantes: lo mismo por cada una.
    const p = await products.get(storeId, polera.id);
    const [s, m] = p.variants;
    const poleraInput = (sStock: number) =>
      productInputSchema.parse({
        name: 'Polera Cóndor',
        price: 120,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['S'], stock: sStock, stockBase: s.stock },
          { optionValues: ['M'], stock: m.stock, stockBase: m.stock },
        ],
      });
    await inventory.record(storeId, stockMovementInputSchema.parse({ productId: polera.id, variantId: s.id, reason: 'restock', quantity: 2 }), user);
    await products.update(storeId, polera.id, poleraInput(s.stock), user);
    expect((await products.get(storeId, polera.id)).variants[0].stock).toBe(s.stock + 2);
    expect(fieldsOf(await rejection(products.update(storeId, polera.id, poleraInput(50), user)))['variants.0.stock']).toMatch(/^S: El stock cambió/);
  });
});
