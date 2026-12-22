import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  customerListQuerySchema,
  orderInputSchema,
  orderListQuerySchema,
  orderStatusInputSchema,
  orderUpdateSchema,
  productInputSchema,
  productListQuerySchema,
  sizeGuideInputSchema,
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
import { SizeGuidesService } from '../store-modules/apparel/size-guides.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { DesignFilesService } from './design-files.service';
import { OrdersService } from './orders.service';

/** Storage falso: devuelve una URL por ruta. */
const fakeDesigns = {
  withUrls: async (files: { area: string | null; name: string; path: string }[]) =>
    files.map((f) => ({ area: f.area, name: f.name, url: `https://firmada/${f.path}`, isImage: !f.path.endsWith('.pdf') })),
} as unknown as DesignFilesService;

/*
 * Pedidos de punta a punta contra un Postgres real (PGlite) con las migraciones
 * del repositorio: precios, stock, estados, ediciones simultáneas y clientes.
 */

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const rates = {
  usdBob: async () => ({ base: 'USD', quote: 'BOB', rate: 6.96, source: 'test', fetchedAt: '' }),
} as unknown as ExchangeRateService;

/** Campos de un error de la API lanzado por un servicio. */
function fieldsOf(error: unknown): Record<string, string> {
  const body = (error as BadRequestException).getResponse() as ApiErrorBody;
  return body.fields ?? {};
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Se esperaba un error');
}

describe('pedidos (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let orders: OrdersService;
  let customers: CustomersService;
  let guides: SizeGuidesService;
  let polera: ProductDto;
  let gorra: ProductDto;
  let taza: ProductDto;
  const storeId = 'store-test';

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    orders = new OrdersService(tenants, rates, config, fakeDesigns);
    customers = new CustomersService(tenants);
    guides = new SizeGuidesService(tenants);

    const guide = await guides.create(
      storeId,
      sizeGuideInputSchema.parse({
        name: 'Polera unisex',
        measures: ['Ancho', 'Largo'],
        rows: [
          { size: 'S', values: [48, 70] },
          { size: 'M', values: [52, 72.5] },
        ],
      }),
    );
    polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Ñandú',
        price: 120,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['S'], stock: 3 },
          { optionValues: ['M'], stock: 1, price: 130 },
        ],
        modules: { apparel: { garment: 'tshirt', printMethods: ['vinyl', 'dtf'], sizeGuideId: guide.id } },
      }),
    );
    gorra = await products.create(
      storeId,
      productInputSchema.parse({ name: 'Gorra importada', price: 10, priceCurrency: 'USD', stock: 2, status: 'active' }),
    );
    taza = await products.create(
      storeId,
      productInputSchema.parse({ name: 'Taza personalizada', price: 45, madeToOrder: true, status: 'active' }),
    );
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  it('guarda y lee los datos del módulo, y filtra por ellos', async () => {
    expect(polera.modules.apparel).toMatchObject({
      garment: 'tshirt',
      printMethods: ['dtf', 'vinyl'],
      customizable: false,
    });
    const list = await products.list(storeId, productListQuerySchema.parse({}), { 'apparel.garment': 'tshirt' });
    expect(list.items.map((p) => p.name)).toEqual(['Polera Ñandú']);
    // Sin fila del módulo cuenta como "no personalizable".
    const notCustom = await products.list(storeId, productListQuerySchema.parse({}), { 'apparel.customizable': 'false' });
    expect(notCustom.total).toBe(3);
    const byMethod = await products.list(storeId, productListQuerySchema.parse({}), { 'apparel.printMethods': 'dtf' });
    expect(byMethod.total).toBe(1);
  });

  it('una guía inexistente es un error en su campo', async () => {
    const error = await rejection(
      products.update(
        storeId,
        polera.id,
        productInputSchema.parse({
          name: polera.name,
          price: 120,
          optionNames: ['Talla'],
          variants: [{ optionValues: ['S'], stock: 3 }, { optionValues: ['M'], stock: 1, price: 130 }],
          modules: { apparel: { sizeGuideId: '99999999-9999-4999-8999-999999999999' } },
        }),
      ),
    );
    expect(fieldsOf(error)).toHaveProperty(['modules.apparel.sizeGuideId']);
    const list = await guides.list(storeId);
    expect(list[0]).toMatchObject({ name: 'Polera unisex', productCount: 1 });
    expect(list[0].rows[1].values).toEqual([52, 72.5]);
  });

  it('crea un pedido: precios en BOB, stock descontado y cliente registrado', async () => {
    const s = polera.variants[0];
    const m = polera.variants[1];
    const order = await orders.create(
      storeId,
      orderInputSchema.parse({
        customerName: 'Ana Pérez',
        customerPhone: '71234567',
        customerEmail: 'ana@gmail.com',
        deliveryType: 'delivery',
        deliveryCity: 'La Paz',
        deliveryAddress: 'Calle 21 de Calacoto',
        deliveryCost: 15,
        discount: 10,
        items: [
          { productId: polera.id, variantId: s.id, quantity: 2 },
          { productId: polera.id, variantId: m.id, quantity: 1, notes: 'Nombre en la espalda: ANA' },
          { productId: gorra.id, quantity: 1 },
          { productId: taza.id, quantity: 5 },
        ],
      }),
      user,
    );
    expect(order).toMatchObject({
      number: 1,
      status: 'pending_payment',
      version: 1,
      // 2 × 120 + 130 + 10 USD × 6,96 + 5 × 45 = 664,60
      subtotal: 664.6,
      discount: 10,
      deliveryCost: 15,
      total: 669.6,
      exchangeRate: 6.96,
    });
    expect(order.items.map((i) => [i.code, i.variantLabel, i.unitPrice, i.lineTotal, i.stockTracked])).toEqual([
      [s.code, 'S', 120, 240, true],
      [m.code, 'M', 130, 130, true],
      [gorra.code, null, 69.6, 69.6, true],
      [taza.code, null, 45, 225, false],
    ]);
    expect(order.items[1].notes).toBe('Nombre en la espalda: ANA');
    expect(order.events.map((e) => e.type)).toEqual(['created']);

    const after = await products.get(storeId, polera.id);
    expect(after.variants.map((v) => v.stock)).toEqual([1, 0]);
    expect((await products.get(storeId, gorra.id)).stock).toBe(1);

    const list = await customers.list(storeId, customerListQuerySchema.parse({ q: 'perez' }));
    expect(list.items[0]).toMatchObject({ name: 'Ana Pérez', orderCount: 1, totalSpent: 669.6, hasAccount: false });
  });

  it('no vende más de lo que hay y no toca el stock si falla', async () => {
    const error = await rejection(
      orders.create(
        storeId,
        orderInputSchema.parse({
          customerName: 'Luis',
          items: [
            { productId: polera.id, variantId: polera.variants[0].id, quantity: 1 },
            { productId: polera.id, variantId: polera.variants[1].id, quantity: 1 },
          ],
        }),
        user,
      ),
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect(fieldsOf(error)).toEqual({ 'items.1': 'Polera Ñandú (M) está agotado' });
    // La primera línea sí tenía stock, pero la transacción se deshizo entera.
    expect((await products.get(storeId, polera.id)).variants[0].stock).toBe(1);
  });

  it('pide la variante de un producto con opciones', async () => {
    const error = await rejection(
      orders.create(
        storeId,
        orderInputSchema.parse({ customerName: 'Luis', items: [{ productId: polera.id, quantity: 1 }] }),
        user,
      ),
    );
    expect(fieldsOf(error)).toEqual({ 'items.0': 'Elige la variante de Polera Ñandú' });
  });

  it('cambia de estado, detecta ediciones simultáneas y devuelve el stock al cancelar', async () => {
    const [first] = (await orders.list(storeId, orderListQuerySchema.parse({ q: '#1' }))).items;
    expect(first).toMatchObject({ number: 1, customerName: 'Ana Pérez', itemCount: 9 });

    const paid = await orders.setStatus(
      storeId,
      first.id,
      orderStatusInputSchema.parse({ status: 'paid', version: 1, paymentMethod: 'qr' }),
      user,
    );
    expect(paid).toMatchObject({ status: 'paid', version: 2, paymentMethod: 'qr' });
    expect(paid.paidAt).not.toBeNull();

    // Alguien con la versión 1 en pantalla intenta otro cambio.
    const stale = await rejection(
      orders.setStatus(storeId, first.id, orderStatusInputSchema.parse({ status: 'preparing', version: 1 }), user),
    );
    expect(stale).toBeInstanceOf(ConflictException);

    // Con recojo no hay "enviado", y con envío no hay "listo para recoger".
    const wrong = await rejection(
      orders.setStatus(storeId, first.id, orderStatusInputSchema.parse({ status: 'ready_for_pickup', version: 2 }), user),
    );
    expect(wrong).toBeInstanceOf(ConflictException);

    // Al enviarlo se anota la guía de la encomienda.
    const shipped = await orders.setStatus(
      storeId,
      first.id,
      orderStatusInputSchema.parse({ status: 'shipped', version: 2, shipmentReference: 'TC-12345' }),
      user,
    );
    expect(shipped).toMatchObject({ status: 'shipped', shipmentReference: 'TC-12345' });

    const cancelled = await orders.setStatus(
      storeId,
      first.id,
      orderStatusInputSchema.parse({ status: 'cancelled', version: 3, note: 'El cliente se arrepintió' }),
      user,
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.events.at(-1)).toMatchObject({
      type: 'status',
      fromStatus: 'shipped',
      toStatus: 'cancelled',
      message: 'El cliente se arrepintió',
      actorEmail: 'dueno@tienda.bo',
    });
    const restored = await products.get(storeId, polera.id);
    expect(restored.variants.map((v) => v.stock)).toEqual([3, 1]);
    expect((await products.get(storeId, gorra.id)).stock).toBe(2);

    expect((await orders.list(storeId, orderListQuerySchema.parse({}))).total).toBe(0);
    expect((await orders.list(storeId, orderListQuerySchema.parse({ view: 'cancelled' }))).total).toBe(1);
    const ana = (await customers.list(storeId, customerListQuerySchema.parse({ q: 'ana' }))).items[0];
    expect(ana).toMatchObject({ orderCount: 0, totalSpent: 0 });
  });

  it('edita los productos de un pedido pendiente ajustando el stock', async () => {
    const ana = (await customers.list(storeId, customerListQuerySchema.parse({ q: 'ana' }))).items[0];
    const order = await orders.create(
      storeId,
      orderInputSchema.parse({
        customerId: ana.id,
        customerName: ana.name,
        items: [{ productId: polera.id, variantId: polera.variants[0].id, quantity: 3 }],
      }),
      user,
    );
    expect((await products.get(storeId, polera.id)).variants[0].stock).toBe(0);

    const edited = await orders.update(
      storeId,
      order.id,
      orderUpdateSchema.parse({
        customerId: ana.id,
        customerName: ana.name,
        version: order.version,
        items: [{ productId: polera.id, variantId: polera.variants[0].id, quantity: 1 }],
      }),
      user,
    );
    expect(edited).toMatchObject({ version: 2, subtotal: 120, total: 120 });
    expect((await products.get(storeId, polera.id)).variants[0].stock).toBe(2);
    expect(edited.events.map((e) => e.type)).toEqual(['created', 'updated']);

    // Ya pagado, los productos no se cambian.
    const paid = await orders.setStatus(
      storeId,
      order.id,
      orderStatusInputSchema.parse({ status: 'paid', version: 2, paymentMethod: 'cash' }),
      user,
    );
    const locked = await rejection(
      orders.update(
        storeId,
        order.id,
        orderUpdateSchema.parse({
          customerName: ana.name,
          version: paid.version,
          items: [{ productId: polera.id, variantId: polera.variants[0].id, quantity: 2 }],
        }),
        user,
      ),
    );
    expect(fieldsOf(locked)).toHaveProperty(['items']);
  });

  it('busca productos vendibles con su precio en BOB y su stock', async () => {
    const found = await orders.sellable(storeId, 'nandu');
    expect(found.map((s) => [s.variantLabel, s.stock])).toEqual([
      ['S', 2],
      ['M', 1],
    ]);
    const gorraRow = (await orders.sellable(storeId, 'gorra'))[0];
    expect(gorraRow).toMatchObject({ currency: 'USD', price: 10, priceBob: 69.6 });
    expect((await orders.sellable(storeId, 'taza'))[0].stock).toBeNull();
  });

  it('con un producto, trae solo sus variantes aunque no se busque nada', async () => {
    const [first] = await orders.sellable(storeId, 'nandu');
    const all = await orders.sellable(storeId, '', first.productId);
    expect(all.map((s) => s.variantLabel)).toEqual(['S', 'M']);
    expect(all.every((s) => s.productId === first.productId)).toBe(true);
  });
});
