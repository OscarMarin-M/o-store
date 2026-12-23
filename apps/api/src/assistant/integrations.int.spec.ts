import { decodeCartLink, MAX_UNITS_PER_PRODUCT, productInputSchema } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { DatabaseService } from '../database/database.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { signAssistantPass, verifyAssistantPass } from './assistant-pass';
import { IntegrationsService } from './integrations.service';

const storeId = 'store-test';
const config = { publicAssetUrl: () => null, platformDomain: 'localhost', storefrontDevPort: '4300' } as unknown as AppConfig;

/** La URL de la tienda sale de platform (no está en la base de prueba). */
class TestIntegrations extends IntegrationsService {
  override async storeUrl() {
    return { name: 'O-store', url: 'http://o-store.localhost:4300' };
  }
}

describe('integración con Ota (Postgres en memoria)', () => {
  let store: TestStore;
  let integrations: IntegrationsService;

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    integrations = new TestIntegrations({} as DatabaseService, tenants, config);
    const products = new ProductsService(tenants, config);
    await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Zorro',
        price: 120,
        status: 'active',
        optionNames: ['Color', 'Talla'],
        variants: [
          { optionValues: ['Negro', 'M'], stock: 3 },
          { optionValues: ['Negro', 'L'], stock: 0 },
        ],
      }),
    );
    await products.create(storeId, productInputSchema.parse({ name: 'Borrador', price: 10, stock: 5 }));
    for (const [name, phone] of [
      ['Ana', '+591 72097731'],
      ['Ana', '72097731'],
      ['Luis', '70000000'],
    ]) {
      await store.tenant.db
        .insertInto('orders')
        .values({ customerName: name, customerPhone: phone, subtotal: '100', total: '100' })
        .execute();
    }
  });

  afterAll(() => store.close());

  it('pedidos de un teléfono, con o sin código de país', async () => {
    const orders = await integrations.ordersByPhone(storeId, '59172097731');
    expect(orders).toHaveLength(2);
    expect(orders[0]).toMatchObject({ status: 'pending_payment', total: 100, url: null });
    expect(orders[0]?.code).toMatch(/^#\d{4}$/);
    expect(await integrations.ordersByPhone(storeId, '123')).toEqual([]);
  });

  it('le dice a Ota el tope de la tienda: cambiarlo en O-stores basta', async () => {
    expect((await integrations.info(storeId)).limits).toEqual({ unitsPerProduct: MAX_UNITS_PER_PRODUCT });
  });

  it('arma el enlace de carrito con la variante elegida (sin importar mayúsculas ni orden)', async () => {
    const [product] = await store.tenant.db.selectFrom('products').select(['slug']).where('name', '=', 'Polera Zorro').execute();
    const result = await integrations.cartLink(storeId, { items: [{ ref: String(product?.slug), options: ['m', 'negro'], quantity: 2 }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary).toBe('2 × Polera Zorro (Negro / M)');
    const url = new URL(result.url);
    expect(url.origin).toBe('http://o-store.localhost:4300');
    const [item] = decodeCartLink(url.searchParams.get('carrito'));
    expect(item).toMatchObject({ slug: String(product?.slug), quantity: 2 });
    expect(item?.variantId).toBeTruthy();
  });

  it('rechaza opciones inexistentes y productos no publicados', async () => {
    const [product] = await store.tenant.db.selectFrom('products').select(['slug']).where('name', '=', 'Polera Zorro').execute();
    const wrong = await integrations.cartLink(storeId, { items: [{ ref: String(product?.slug), options: ['Rojo', 'S'], quantity: 1 }] });
    expect(wrong).toMatchObject({ ok: false });
    if (!wrong.ok) expect(wrong.error).toContain('Negro / M');
    const [draft] = await store.tenant.db.selectFrom('products').select(['slug']).where('name', '=', 'Borrador').execute();
    expect(await integrations.cartLink(storeId, { items: [{ ref: String(draft?.slug), options: [], quantity: 1 }] })).toMatchObject({ ok: false });
  });

  it('no arma un carrito que la tienda no aceptaría: hasta 10 por producto, sumando tallas', async () => {
    const [product] = await store.tenant.db.selectFrom('products').select(['slug']).where('name', '=', 'Polera Zorro').execute();
    const item = (quantity: number) => ({ ref: String(product?.slug), options: ['Negro', 'M'], quantity });
    expect(await integrations.cartLink(storeId, { items: [item(10)] })).toMatchObject({ ok: true });
    const over = await integrations.cartLink(storeId, { items: [item(6), item(5)] });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain('hasta 10 unidades de «Polera Zorro»');
  });
});

describe('pases con el asistente', () => {
  it('solo acepta pases del asistente con el secreto compartido', async () => {
    const { SignJWT } = await import('jose');
    const key = new TextEncoder().encode('s3creto');
    const fromAssistant = await new SignJWT({ sid: 'tienda-1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('whatsapp-assistant')
      .setAudience('o-stores')
      .setExpirationTime('1m')
      .sign(key);
    expect(await verifyAssistantPass('s3creto', fromAssistant)).toBe('tienda-1');
    expect(await verifyAssistantPass('otro', fromAssistant)).toBeNull();
    // Un pase que O-stores emite para el asistente no sirve de vuelta.
    const { token } = await signAssistantPass('s3creto', { storeId: 'tienda-1', typ: 'event' }, 60);
    expect(await verifyAssistantPass('s3creto', token)).toBeNull();
  });
});
