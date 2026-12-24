import type { AuthUser } from '../auth/auth.types';
import { NotFoundException } from '@nestjs/common';
import {
  checkoutInputSchema,
  deliveryMethodInputSchema,
  orderAttentionQuerySchema,
  orderInputSchema,
  orderListQuerySchema,
  productInputSchema,
  type ApiErrorBody,
  type DeliveryMethodDto,
  type ProductDto,
} from '@o-stores/contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { SupabaseAdmin } from '../database/database.module';
import { DeliveryService } from '../delivery/delivery.service';
import { PaymentsService } from '../payments/payments.service';
import { todayInLaPaz } from '../common/today';
import { ReportsService } from '../reports/reports.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { DesignFilesService } from './design-files.service';
import { OrdersService } from './orders.service';

/** Storage falso: devuelve una URL por ruta. */
const fakeDesigns = {
  createProofUpload: async (store: string, orderId: string, ext: string) => ({
    path: `${DesignFilesService.proofPrefix(store, orderId)}comprobante.${ext}`,
    signedUrl: 'https://subida',
  }),
  readUrl: async (path: string) => `https://firmada/${path}`,
  // La huella depende solo del nombre: dos pedidos con «comprobante.jpg» son el mismo archivo.
  sha256: async (path: string) => `huella-${path.split('/').pop()}`,
  withUrls: async (files: { area: string | null; name: string; path: string }[]) =>
    files.map((f) => ({ area: f.area, name: f.name, url: `https://firmada/${f.path}`, isImage: !f.path.endsWith('.pdf') })),
} as unknown as DesignFilesService;

/* Compra desde la tienda pública: entregas, invitado, enlace privado y vencimiento. */

const config = { publicAssetUrl: (path: string | null) => (path ? `https://publico/${path}` : null) } as unknown as AppConfig;
const rates = { usdBob: async () => ({ rate: 6.96 }) } as unknown as ExchangeRateService;
const storeId = 'store-test';
const owner = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' } as AuthUser;

function fieldsOf(error: unknown): Record<string, string> {
  return ((error as NotFoundException).getResponse() as ApiErrorBody).fields ?? {};
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Se esperaba un error');
}

describe('compra en la tienda pública (Postgres en memoria)', () => {
  let store: TestStore;
  let orders: OrdersService;
  let products: ProductsService;
  let delivery: DeliveryService;
  let polera: ProductDto;
  let borrador: ProductDto;
  let envio: DeliveryMethodDto;
  let recojo: DeliveryMethodDto;

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = {
      ...store.tenants,
      enabledStores: async () => [{ id: storeId }],
    } as unknown as TenantDbService;
    orders = new OrdersService(tenants, rates, config, fakeDesigns);
    products = new ProductsService(tenants, config);
    delivery = new DeliveryService(tenants);

    polera = await products.create(storeId, productInputSchema.parse({ name: 'Polera Illimani', price: 100, stock: 50, status: 'active' }));
    borrador = await products.create(storeId, productInputSchema.parse({ name: 'Sudadera en prueba', price: 200, stock: 5 }));
    envio = await delivery.create(
      storeId,
      deliveryMethodInputSchema.parse({
        name: 'Envío en La Paz',
        type: 'delivery',
        freeFrom: 300,
        zones: [
          { name: 'Zona Sur', price: 15 },
          { name: 'El Alto', price: 25 },
        ],
      }),
    );
    recojo = await delivery.create(
      storeId,
      deliveryMethodInputSchema.parse({ name: 'Recojo en Sopocachi', type: 'pickup', pickupAddress: 'Av. 20 de Octubre 123, de 10 a 19' }),
    );
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  const guest = (extra: Record<string, unknown> = {}) =>
    checkoutInputSchema.parse({
      customerName: 'Lucía Mamani',
      customerPhone: '76543210',
      deliveryMethodId: envio.id,
      deliveryZoneId: envio.zones[1].id,
      deliveryAddress: 'Calle 5, Ciudad Satélite',
      items: [{ productId: polera.id, quantity: 2 }],
      ...extra,
    });

  it('edita zonas conservando las que tienen id', async () => {
    const edited = await delivery.update(
      storeId,
      envio.id,
      deliveryMethodInputSchema.parse({
        name: 'Envío en La Paz',
        type: 'delivery',
        freeFrom: 300,
        zones: [
          { id: envio.zones[1].id, name: 'El Alto', price: 25 },
          { id: envio.zones[0].id, name: 'Zona Sur', price: 15 },
          { name: 'Centro', price: 10 },
        ],
      }),
    );
    expect(edited.zones.map((z) => z.name)).toEqual(['El Alto', 'Zona Sur', 'Centro']);
    expect(edited.zones[0].id).toBe(envio.zones[1].id);
    envio = edited;
  });

  it('un invitado compra: el envío sale de la zona y recibe su enlace privado', async () => {
    const { order, accessToken } = await orders.checkout(storeId, guest({ deliveryZoneId: envio.zones[0].id }));
    expect(order).toMatchObject({
      number: 1,
      status: 'pending_payment',
      deliveryMethodName: 'Envío en La Paz',
      deliveryZoneName: 'El Alto',
      subtotal: 200,
      deliveryCost: 25,
      total: 225,
    });
    expect(order.expiresAt).not.toBeNull();
    expect(accessToken.length).toBeGreaterThanOrEqual(32);

    const seen = await orders.publicOrder(storeId, accessToken);
    expect(seen.number).toBe(1);
    expect(seen.history.map((h) => h.status)).toEqual(['pending_payment']);
    await expect(orders.publicOrder(storeId, 'inventado')).rejects.toBeInstanceOf(NotFoundException);

    // El enlace no se guarda: solo su huella.
    const row = await store.tenant.db.selectFrom('orders').select('accessTokenHash').executeTakeFirstOrThrow();
    expect(row.accessTokenHash).not.toBe(accessToken);
    expect(row.accessTokenHash).toHaveLength(64);
  });

  it('envío gratis desde el monto de la forma; el recojo no cuesta', async () => {
    const free = await orders.checkout(storeId, guest({ items: [{ productId: polera.id, quantity: 3 }] }));
    expect(free.order).toMatchObject({ subtotal: 300, deliveryCost: 0, total: 300 });

    const pickup = await orders.checkout(
      storeId,
      guest({ deliveryMethodId: recojo.id, deliveryZoneId: null, items: [{ productId: polera.id, quantity: 1 }] }),
    );
    expect(pickup.order).toMatchObject({ deliveryType: 'pickup', deliveryCost: 0, deliveryAddress: null });
  });

  it('pide zona y dirección, y no vende borradores', async () => {
    const noZone = await rejection(orders.checkout(storeId, guest({ deliveryZoneId: null })));
    expect(fieldsOf(noZone)).toEqual({ deliveryZoneId: 'Elige la zona de entrega' });
    const noAddress = await rejection(orders.checkout(storeId, guest({ deliveryAddress: null })));
    expect(fieldsOf(noAddress)).toEqual({ deliveryAddress: 'Escribe la dirección de entrega' });
    const draft = await rejection(orders.checkout(storeId, guest({ items: [{ productId: borrador.id, quantity: 1 }] })));
    expect(fieldsOf(draft)).toEqual({ 'items.0': 'Sudadera en prueba ya no está a la venta; quítalo del carrito' });
  });

  it('encomienda: pide departamento y empresa, cobra la comisión y guarda la empresa', async () => {
    const encomienda = await delivery.create(
      storeId,
      deliveryMethodInputSchema.parse({ name: 'Encomienda', type: 'delivery', price: 10, asksCity: true, asksCarrier: true }),
    );
    const base = { deliveryMethodId: encomienda.id, deliveryZoneId: null, deliveryCity: 'Santa Cruz', deliveryAddress: 'Recoge Ana Pérez, CI 1234567' };
    const noCarrier = await rejection(orders.checkout(storeId, guest(base)));
    expect(fieldsOf(noCarrier)).toEqual({ deliveryCarrier: 'Escribe la empresa de transporte que prefieres' });
    // En una encomienda no se pide una dirección, sino quién recoge: igual en la tienda y en el admin.
    const nobody = { ...base, deliveryCarrier: 'Trans Copacabana', deliveryAddress: null };
    const asksWho = { deliveryAddress: 'Escribe quién recoge la encomienda' };
    expect(fieldsOf(await rejection(orders.checkout(storeId, guest(nobody))))).toEqual(asksWho);
    const items = [{ productId: polera.id, quantity: 1 }];
    const byHand = orderInputSchema.parse({ ...nobody, customerName: 'Ana', deliveryType: 'delivery', items });
    expect(fieldsOf(await rejection(orders.create(storeId, byHand, { id: '11111111-1111-4111-8111-111111111111', email: 'equipo@tienda.bo' })))).toEqual(asksWho);
    const { order } = await orders.checkout(storeId, guest({ ...base, deliveryCarrier: 'Trans Copacabana', items: [{ productId: polera.id, quantity: 1 }] }));
    expect(order).toMatchObject({ deliveryCity: 'Santa Cruz', deliveryCarrier: 'Trans Copacabana', deliveryCost: 10, total: 110 });
  });

  it('guarda los diseños del cliente y rechaza archivos de otra tienda', async () => {
    const design = { area: 'front', path: `${storeId}/designs/abc.png`, name: 'logo.png' };
    const { order } = await orders.checkout(
      storeId,
      guest({ deliveryMethodId: recojo.id, deliveryZoneId: null, items: [{ productId: polera.id, quantity: 1, designs: [design] }] }),
    );
    expect(order.items[0].designs).toEqual([
      { area: 'front', name: 'logo.png', url: `https://firmada/${storeId}/designs/abc.png`, isImage: true },
    ]);
    const foreign = await rejection(
      orders.checkout(
        storeId,
        guest({ items: [{ productId: polera.id, quantity: 1, designs: [{ ...design, path: 'otra-tienda/designs/x.png' }] }] }),
      ),
    );
    expect(fieldsOf(foreign)).toEqual({ 'items.0': 'Algún diseño no pertenece a esta tienda; vuelve a subirlo' });
  });

  it('desde el admin se respeta el costo escrito', async () => {
    const order = await orders.create(
      storeId,
      orderInputSchema.parse({
        customerName: 'Pedro',
        deliveryType: 'delivery',
        deliveryMethodId: envio.id,
        deliveryZoneId: envio.zones[1].id,
        deliveryAddress: 'Av. Busch',
        deliveryCost: 5,
        items: [{ productId: borrador.id, quantity: 1 }],
      }),
      { id: '11111111-1111-4111-8111-111111111111', email: 'equipo@tienda.bo' },
    );
    expect(order).toMatchObject({ deliveryZoneName: 'Zona Sur', deliveryCost: 5, total: 205 });
  });

  it('«Mis pedidos»: resume los pedidos de los enlaces guardados e ignora los desconocidos', async () => {
    const first = await orders.checkout(storeId, guest({ deliveryMethodId: recojo.id, deliveryZoneId: null, deliveryAddress: null }));
    const second = await orders.checkout(
      storeId,
      guest({ deliveryMethodId: recojo.id, deliveryZoneId: null, deliveryAddress: null, items: [{ productId: polera.id, quantity: 3 }] }),
    );
    const list = await orders.lookup(storeId, [first.accessToken, 'x'.repeat(43), second.accessToken]);
    expect(list.map((o) => o.number)).toEqual([second.order.number, first.order.number]);
    expect(list[0]).toMatchObject({ token: second.accessToken, status: 'pending_payment', total: 300, itemCount: 3, proofSent: false });
    expect(list[0].expiresAt).not.toBeNull();
    expect(await orders.lookup(storeId, ['y'.repeat(43)])).toEqual([]);
  });

    it('pago con QR: el pedido muestra el QR, acepta solo su comprobante y ya no vence', async () => {
    const payments = new PaymentsService(store.tenants as unknown as TenantDbService, config, {} as SupabaseAdmin);
    // Una ruta de otra tienda o carpeta no se acepta como QR.
    const badQr = await rejection(payments.update(storeId, { qrPath: 'otra-tienda/payments/qr.png', instructions: null }));
    expect(fieldsOf(badQr)).toHaveProperty('qrPath');
    const settings = await payments.update(storeId, { qrPath: `${storeId}/payments/qr.png`, instructions: 'Banco Unión, a nombre de O-store' });
    expect(settings.qrUrl).toBe(`https://publico/${storeId}/payments/qr.png`);

    const { accessToken } = await orders.checkout(storeId, guest());
    const seen = await orders.publicOrder(storeId, accessToken);
    expect(seen.payment).toEqual({ qrUrl: settings.qrUrl, instructions: 'Banco Unión, a nombre de O-store' });
    expect(seen.proof).toBeNull();

    const upload = await orders.proofUpload(storeId, accessToken, 'jpg');
    const other = await rejection(orders.submitProof(storeId, accessToken, `${storeId}/proofs/otro-pedido/x.jpg`, 'ABC12345'));
    expect(fieldsOf(other)).toHaveProperty('path');

    const sent = await orders.submitProof(storeId, accessToken, upload.path, 'ABC12345');
    expect(sent.proof).toMatchObject({ url: `https://firmada/${upload.path}`, isImage: true });
    expect(sent.paymentReference).toBe('ABC12345');
    expect(sent.expiresAt).toBeNull();
    expect(sent.status).toBe('pending_payment');
    const note = await store.tenant.db.selectFrom('orderEvents').select('message').where('type', '=', 'note').orderBy('createdAt', 'desc').executeTakeFirstOrThrow();
    expect(note.message).toBe('El cliente envió el comprobante de pago (n.º de transacción ABC12345)');

    // Otro pedido no puede usar el mismo n.º de transacción ni el mismo archivo.
    const second = await orders.checkout(storeId, guest());
    const secondUpload = await orders.proofUpload(storeId, second.accessToken, 'jpg');
    const sameRef = await rejection(orders.submitProof(storeId, second.accessToken, secondUpload.path.replace('comprobante', 'otro'), 'ABC12345'));
    expect(fieldsOf(sameRef)).toHaveProperty('reference');
    const sameFile = await rejection(orders.submitProof(storeId, second.accessToken, secondUpload.path, 'XYZ98765'));
    expect(fieldsOf(sameFile)).toHaveProperty('path');
    // El mismo pedido sí puede reemplazar su comprobante con su propio número.
    await orders.submitProof(storeId, accessToken, upload.path, 'ABC12345');
    // Al confirmar, la tienda tampoco puede anotar un número ya usado.
    const secondId = (await store.tenant.db.selectFrom('orders').select(['id', 'version']).where('number', '=', second.order.number).executeTakeFirstOrThrow());
    const confirmDup = await rejection(
      orders.setStatus(storeId, secondId.id, { status: 'paid', version: secondId.version, paymentMethod: 'qr', paymentReference: 'ABC12345' }, owner),
    );
    expect(fieldsOf(confirmDup)).toHaveProperty('reference');
    await orders.setStatus(storeId, secondId.id, { status: 'cancelled', version: secondId.version, note: 'Prueba' }, owner);
    // El menú del admin lo cuenta como comprobante por revisar.
    expect(await orders.attention(storeId)).toMatchObject({ toReview: 1 });
  });

  it('cancela solo los pedidos online sin pagar que vencieron y devuelve su stock', async () => {
    const before = (await products.get(storeId, polera.id)).stock;
    // 25 horas después, con el plazo por defecto de 24.
    const later = new Date(Date.now() + 25 * 3_600_000);
    const cancelled = await orders.expireUnpaid(storeId, later);
    // Los 5 pedidos anteriores (8 poleras) y los 2 de «Mis pedidos» (2 + 3).
    expect(cancelled).toBe(7);
    expect((await products.get(storeId, polera.id)).stock).toBe(before + 13);

    const events = await store.tenant.db
      .selectFrom('orderEvents')
      .select(['message', 'actorEmail'])
      .where('toStatus', '=', 'cancelled')
      .where('actorEmail', 'is', null)
      .execute();
    expect(events[0]).toEqual({ message: 'Cancelado solo: no se pagó en 24 horas', actorEmail: null });
    // El pedido del admin no vence.
    const admin = await store.tenant.db.selectFrom('orders').select('status').where('channel', '=', 'admin').executeTakeFirstOrThrow();
    expect(admin.status).toBe('pending_payment');
    // El que tiene comprobante espera la revisión de la tienda.
    const withProof = await store.tenant.db.selectFrom('orders').select('status').where('paymentProofAt', 'is not', null).executeTakeFirstOrThrow();
    expect(withProof.status).toBe('pending_payment');
    expect(await orders.expireUnpaid(storeId, later)).toBe(0);
  });

  it('la compra con el enlace de Ota cuenta como WhatsApp y la bitácora dice por dónde pasó cada cosa', async () => {
    const { order } = await orders.checkout(storeId, guest({ origin: 'whatsapp', deliveryZoneId: envio.zones[0].id }));
    const row = await store.tenant.db.selectFrom('orders').select(['id', 'channel']).where('number', '=', order.number).executeTakeFirstOrThrow();
    expect(row.channel).toBe('whatsapp');

    const reports = new ReportsService(store.tenants as unknown as TenantDbService);
    const today = todayInLaPaz();
    const { summary, items } = await reports.activity(storeId, today);
    expect(summary.day).toBe(today);
    expect(summary.newOrders).toBeGreaterThanOrEqual(8);
    // Los 7 vencidos y el cancelado a mano en la prueba del comprobante repetido.
    expect(summary.cancelled).toBe(8);
    // Lo último primero: la compra por WhatsApp.
    expect(items[0]).toMatchObject({ kind: 'order', origin: 'whatsapp', text: 'Pedido hecho con el enlace de Ota', orderId: row.id });
    const origins = new Set(items.map((i) => i.origin));
    expect([...origins]).toEqual(expect.arrayContaining(['online', 'whatsapp', 'admin', 'system']));
    expect(items.find((i) => i.origin === 'system')?.text).toBe('Pasó a «Cancelado»: Cancelado solo: no se pagó en 24 horas');

    const daily = await reports.daily(storeId, today, today);
    expect(daily.days).toHaveLength(1);
    expect(daily.days[0]?.cancelled).toBe(8);
    const csv = await reports.dailyCsv(storeId, today, today);
    expect(csv.split('\r\n')[0]).toContain('Día;Ventas (Bs);Pedidos pagados');
  });
});

describe('compra: reintentos, tope y vencimiento (Postgres en memoria)', () => {
  let store: TestStore;
  let orders: OrdersService;
  let products: ProductsService;
  let polera: ProductDto;
  let talla: ProductDto;
  let recojo: DeliveryMethodDto;
  const later = new Date(Date.now() + 25 * 3_600_000);
  const key = (letter: string) => letter.repeat(32);

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    orders = new OrdersService(tenants, rates, config, fakeDesigns);
    products = new ProductsService(tenants, config);
    polera = await products.create(storeId, productInputSchema.parse({ name: 'Polera Illimani', price: 100, stock: 50, status: 'active' }));
    talla = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Sajama',
        price: 100,
        status: 'active',
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['M'], stock: 30 },
          { optionValues: ['L'], stock: 30 },
        ],
      }),
    );
    recojo = await new DeliveryService(tenants).create(
      storeId,
      deliveryMethodInputSchema.parse({ name: 'Recojo en Sopocachi', type: 'pickup', pickupAddress: 'Av. 20 de Octubre 123' }),
    );
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  const guest = (extra: Record<string, unknown> = {}) =>
    checkoutInputSchema.parse({
      customerName: 'Lucía Mamani',
      customerPhone: '76543210',
      deliveryMethodId: recojo.id,
      items: [{ productId: polera.id, quantity: 2 }],
      ...extra,
    });
  const stock = async () => (await products.get(storeId, polera.id)).stock;
  const count = async () => Number((await store.tenant.db.selectFrom('orders').select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);

  it('un pedido con el enlace de Ota también vence y devuelve su stock', async () => {
    const before = await stock();
    const { order, accessToken } = await orders.checkout(storeId, guest({ origin: 'whatsapp' }));
    // El cliente ve hasta cuándo puede pagar, en su pedido y en «Mis pedidos».
    expect(order.expiresAt).not.toBeNull();
    expect((await orders.lookup(storeId, [accessToken]))[0].expiresAt).toBe(order.expiresAt);
    expect(await stock()).toBe(before - 2);
    // Inicio del admin lo cuenta entre los que vencen pronto.
    const home = await new ReportsService(store.tenants as unknown as TenantDbService).home(storeId, false, new Date(Date.now() + 20 * 3_600_000));
    expect(home.attention.expiringSoon).toBe(1);
    expect(await orders.expireUnpaid(storeId, later)).toBe(1);
    expect(await stock()).toBe(before);
  });

  it('por vencer: sale en la lista, se le recuerda el pago y con más tiempo no se cancela', async () => {
    const { order, accessToken } = await orders.checkout(storeId, guest());
    const { id } = await store.tenant.db.selectFrom('orders').select('id').where('number', '=', order.number).executeTakeFirstOrThrow();
    const expiring = async () => (await orders.list(storeId, orderListQuerySchema.parse({ view: 'expiring' }))).items;
    const row = (await expiring()).find((o) => o.id === id);
    expect(row).toMatchObject({ expiresAt: order.expiresAt, remindedAt: null });

    const reminded = await orders.markReminded(storeId, id, owner);
    expect(reminded.remindedAt).not.toBeNull();
    // Escribirle no cambia el pedido: quien lo esté editando no recibe un choque.
    expect(reminded.version).toBe(1);

    const held = await orders.extendHold(storeId, id, owner);
    expect(Date.parse(held.expiresAt ?? '') - Date.parse(order.expiresAt ?? '')).toBe(24 * 3_600_000);
    expect(held.events.map((e) => e.message)).toEqual(expect.arrayContaining(['Se le recordó el pago por WhatsApp', 'Se le dieron 24 horas más para pagar']));
    // El cliente ve el plazo nuevo, en su pedido y en «Mis pedidos».
    expect((await orders.publicOrder(storeId, accessToken)).expiresAt).toBe(held.expiresAt);
    expect((await orders.lookup(storeId, [accessToken]))[0].expiresAt).toBe(held.expiresAt);

    // A las 25 h ya no se cancela; a las 49, sí.
    expect(await orders.expireUnpaid(storeId, later)).toBe(0);
    expect(await orders.expireUnpaid(storeId, new Date(Date.now() + 49 * 3_600_000))).toBe(1);
    expect((await orders.get(storeId, id)).events.at(-1)?.message).toContain('tiempo extra');
    expect((await expiring()).some((o) => o.id === id)).toBe(false);
    expect(await rejection(orders.extendHold(storeId, id, owner))).toMatchObject({ status: 409 });
  });

  it('un pedido del admin o con comprobante no sale en «Por vencer»', async () => {
    const byHand = await orders.create(
      storeId,
      orderInputSchema.parse({ customerName: 'Rosa', deliveryType: 'pickup', items: [{ productId: polera.id, quantity: 1 }] }),
      owner,
    );
    const { order, accessToken } = await orders.checkout(storeId, guest());
    const upload = await orders.proofUpload(storeId, accessToken, 'png');
    await orders.submitProof(storeId, accessToken, upload.path.replace('comprobante', 'por-vencer'), 'PORVENCER1');
    const { items } = await orders.list(storeId, orderListQuerySchema.parse({ view: 'expiring', pageSize: 100 }));
    expect(items.map((o) => o.number)).not.toContain(byHand.number);
    expect(items.map((o) => o.number)).not.toContain(order.number);
    expect(byHand.expiresAt).toBeNull();
  });

  it('decir que se subió un comprobante sin subirlo no evita que el pedido venza', async () => {
    const { accessToken } = await orders.checkout(storeId, guest());
    const upload = await orders.proofUpload(storeId, accessToken, 'jpg');
    const missing = { status: 404, statusCode: '404', message: 'Object not found' };
    const realDesigns = new DesignFilesService({
      storage: { from: () => ({ download: async () => ({ data: null, error: missing }) }) },
    } as unknown as SupabaseAdmin);
    const withStorage = new OrdersService(store.tenants as unknown as TenantDbService, rates, config, realDesigns);
    expect(fieldsOf(await rejection(withStorage.submitProof(storeId, accessToken, upload.path, 'INVENTADO1')))).toHaveProperty('path');
    expect((await orders.publicOrder(storeId, accessToken)).proof).toBeNull();
    expect(await orders.expireUnpaid(storeId, later)).toBe(1);
  });

  it('repetir el envío con la misma clave devuelve el mismo pedido, sin descontar dos veces', async () => {
    const [before, orderCount] = [await stock(), await count()];
    const input = guest({ attemptKey: key('a') });
    const first = await orders.checkout(storeId, input);
    const again = await orders.checkout(storeId, input);
    expect(again.order.number).toBe(first.order.number);
    // El enlace privado que perdió el cliente vuelve a llegarle, y funciona.
    expect(again.accessToken).toBe(first.accessToken);
    expect((await orders.publicOrder(storeId, again.accessToken)).number).toBe(first.order.number);
    expect(await count()).toBe(orderCount + 1);
    expect(await stock()).toBe(before - 2);
    // Con otra clave es otra compra.
    const other = await orders.checkout(storeId, guest({ attemptKey: key('b') }));
    expect(other.order.number).not.toBe(first.order.number);
  });

  it('dos envíos a la vez: el que choca recibe el pedido del otro', async () => {
    const first = await orders.checkout(storeId, guest({ attemptKey: key('c') }));
    const before = await stock();
    // El segundo no vio el pedido al empezar (el primero aún no terminaba) y choca al guardar.
    const service = orders as unknown as { placedOrder: (...args: unknown[]) => Promise<unknown> };
    const placed = service.placedOrder.bind(orders);
    let calls = 0;
    service.placedOrder = (...args) => (++calls === 1 ? Promise.resolve(null) : placed(...args));
    try {
      const second = await orders.checkout(storeId, guest({ attemptKey: key('c') }));
      expect(second.order.number).toBe(first.order.number);
    } finally {
      service.placedOrder = placed;
    }
    expect(await stock()).toBe(before);
  });

  it('la clave del intento debe tener la forma de un enlace privado', () => {
    for (const attemptKey of ['corta', 'a'.repeat(31) + '/', 'a'.repeat(33)]) {
      expect(() => guest({ attemptKey })).toThrow();
    }
  });

  it('limita las unidades por producto en la tienda, sumando tallas, pero no en el admin', async () => {
    const before = await stock();
    const tooMany = await rejection(orders.checkout(storeId, guest({ items: [{ productId: polera.id, quantity: 11 }] })));
    expect(fieldsOf(tooMany)['items.0']).toContain('Máximo 10 unidades de Polera Illimani');
    expect(await stock()).toBe(before);

    const [m, l] = talla.variants;
    const line = (variantId: string, quantity: number) => ({ productId: talla.id, variantId, quantity });
    const bySize = await rejection(orders.checkout(storeId, guest({ items: [line(m.id, 6), { productId: polera.id, quantity: 1 }, line(l.id, 5)] })));
    expect(Object.keys(fieldsOf(bySize))).toEqual(['items.2']);
    await expect(orders.checkout(storeId, guest({ items: [line(m.id, 5), line(l.id, 5), { productId: polera.id, quantity: 10 }] }))).resolves.toBeDefined();

    const admin = orderInputSchema.parse({ customerName: 'Colegio', deliveryType: 'pickup', items: [line(m.id, 20)] });
    await expect(orders.create(storeId, admin, owner)).resolves.toMatchObject({ channel: 'admin' });
  });
});

describe('novedades de los clientes y clientes que vuelven (Postgres en memoria)', () => {
  let store: TestStore;
  let orders: OrdersService;
  let polera: ProductDto;
  let recojo: DeliveryMethodDto;

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    orders = new OrdersService(tenants, rates, config, fakeDesigns);
    polera = await new ProductsService(tenants, config).create(
      storeId,
      productInputSchema.parse({ name: 'Polera Illimani', price: 100, stock: 500, status: 'active' }),
    );
    recojo = await new DeliveryService(tenants).create(
      storeId,
      deliveryMethodInputSchema.parse({ name: 'Recojo en Sopocachi', type: 'pickup', pickupAddress: 'Av. 20 de Octubre 123' }),
    );
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  const guest = (extra: Record<string, unknown> = {}) =>
    checkoutInputSchema.parse({
      customerName: 'Lucía Mamani',
      customerPhone: '76543210',
      deliveryMethodId: recojo.id,
      items: [{ productId: polera.id, quantity: 1 }],
      ...extra,
    });
  const row = (number: number) =>
    store.tenant.db.selectFrom('orders').select(['id', 'version', 'customerId', 'customerName']).where('number', '=', number).executeTakeFirstOrThrow();
  const buy = async (extra: Record<string, unknown> = {}) => {
    const { order, accessToken } = await orders.checkout(storeId, guest(extra));
    return { ...(await row(order.number)), number: order.number, accessToken };
  };
  const customers = () => store.tenant.db.selectFrom('customers').selectAll().orderBy('createdAt').execute();
  /** Deja atrás todo lo ocurrido hasta ahora: como si hubiera pasado un rato. */
  const age = (minutes: number) =>
    store.tenant.db
      .updateTable('orderEvents')
      .set((eb) => ({ createdAt: sql<Date>`${eb.ref('createdAt')} - make_interval(mins => ${minutes})` }))
      .execute();
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it('avisa de cada pedido nuevo y de cada comprobante, en orden y con lo que se lee en el aviso', async () => {
    const first = await buy();
    const upload = await orders.proofUpload(storeId, first.accessToken, 'jpg');
    await orders.submitProof(storeId, first.accessToken, upload.path, 'ABC12345');
    const second = await buy({ customerName: 'Tomás Quispe', customerPhone: '70000001', origin: 'whatsapp' });

    const { news, checkedAt } = await orders.attention(storeId, ago(1));
    expect(news.map((n) => [n.kind, n.orderId, n.number, n.customerName, n.total])).toEqual([
      ['order', first.id, first.number, 'Lucía Mamani', 100],
      ['proof', first.id, first.number, 'Lucía Mamani', 100],
      ['order', second.id, second.number, 'Tomás Quispe', 100],
    ]);
    expect(Math.abs(Date.parse(checkedAt) - Date.now())).toBeLessThan(60_000);
    // Preguntar otra vez repite los mismos ids: así el admin sabe que ya los mostró.
    expect((await orders.attention(storeId, checkedAt)).news.map((n) => n.id)).toEqual(news.map((n) => n.id));
  });

  it('no avisa de lo que hace el equipo ni de pedidos ya cancelados', async () => {
    await age(60);
    const manual = await orders.create(
      storeId,
      orderInputSchema.parse({ customerName: 'Rosa', deliveryType: 'pickup', items: [{ productId: polera.id, quantity: 1 }] }),
      owner,
    );
    await orders.addNote(storeId, manual.id, { message: 'Pasa mañana' }, owner);
    const bought = await buy();
    await orders.addNote(storeId, bought.id, { message: 'Llamar antes' }, owner);
    expect((await orders.attention(storeId, ago(1))).news.map((n) => [n.kind, n.orderId])).toEqual([['order', bought.id]]);

    await orders.setStatus(storeId, bought.id, { status: 'cancelled', version: (await row(bought.number)).version, note: 'Se arrepintió' }, owner);
    expect((await orders.attention(storeId, ago(1))).news).toEqual([]);
  });

  it('mira solo lo reciente: unos minutos sin fecha y, como mucho, medio día', async () => {
    await age(60);
    const old = await buy();
    await age(30);
    expect((await orders.attention(storeId)).news).toEqual([]);
    expect((await orders.attention(storeId, ago(45))).news.map((n) => n.orderId)).toEqual([old.id]);
    await age(13 * 60);
    expect((await orders.attention(storeId, ago(20 * 60))).news).toEqual([]);
    expect(() => orderAttentionQuerySchema.parse({ since: 'ayer' })).toThrow();
  });

  it('quien vuelve sin correo se reconoce por el teléfono, aunque lo escriba de otra forma', async () => {
    const before = (await customers()).length;
    const first = await buy({ customerName: 'Marco Flores', customerPhone: '71112233' });
    const again = await buy({ customerName: 'Marco Flores', customerPhone: '+591 7111-2233' });
    expect(again.customerId).toBe(first.customerId);
    expect(await customers()).toHaveLength(before + 1);
  });

  it('mismo teléfono y otro nombre: una sola ficha sin cambios y cada pedido con su nombre', async () => {
    const first = await buy({ customerName: 'Elena Rojas', customerPhone: '72223344' });
    const card = (await customers()).find((c) => c.id === first.customerId);
    const brother = await buy({ customerName: 'Iván Rojas', customerPhone: '72223344', customerEmail: 'ivan@correo.bo' });
    expect(brother).toMatchObject({ customerId: first.customerId, customerName: 'Iván Rojas' });
    // Ni su nombre ni su correo pasan a la ficha de otra persona.
    expect((await customers()).find((c) => c.id === first.customerId)).toEqual(card);
  });

  it('el correo manda sobre el teléfono, y un número incompleto no une a nadie', async () => {
    const byEmail = await buy({ customerName: 'Sara Choque', customerPhone: '73334455', customerEmail: 'sara@correo.bo' });
    const other = await buy({ customerName: 'Pablo Choque', customerPhone: '74445566' });
    const both = await buy({ customerName: 'Sara Choque', customerPhone: '74445566', customerEmail: 'SARA@correo.bo' });
    expect(both.customerId).toBe(byEmail.customerId);
    expect(both.customerId).not.toBe(other.customerId);

    const manual = (customerName: string) =>
      orders.create(
        storeId,
        orderInputSchema.parse({ customerName, customerPhone: '123456', deliveryType: 'pickup', items: [{ productId: polera.id, quantity: 1 }] }),
        owner,
      );
    const [a, b] = [await manual('Uno'), await manual('Dos')];
    expect((await row(a.number)).customerId).not.toBe((await row(b.number)).customerId);
  });

  it('con fichas repetidas de antes, usa siempre la más antigua', async () => {
    const add = (name: string, createdAt: Date) =>
      store.tenant.db.insertInto('customers').values({ name, phone: '75556677', createdAt } as never).returning('id').executeTakeFirstOrThrow();
    await add('Repetida nueva', new Date('2026-12-10'));
    const oldest = await add('Repetida vieja', new Date('2026-12-01'));
    expect((await buy({ customerPhone: '75556677' })).customerId).toBe(oldest.id);
  });
});
