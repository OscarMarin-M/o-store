import { productListQuerySchema, storefrontQuerySchema } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CategoriesService } from '../catalog/categories.service';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';
import { DatabaseService } from '../database/database.service';
import { DeliveryService } from '../delivery/delivery.service';
import { SizeGuidesService } from '../store-modules/apparel/size-guides.service';
import { StorefrontService } from '../storefront/storefront.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { seedDemo } from './seed-demo';

describe('datos de prueba de ropa (Postgres en memoria)', () => {
  let store: TestStore;
  const uploads: string[] = [];
  let services: Map<unknown, unknown>;

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    const config = { publicAssetUrl: (p: string | null) => p } as AppConfig;
    const supabase = {
      storage: { from: () => ({ upload: async (path: string) => (uploads.push(path), { error: null }) }) },
    } as unknown as SupabaseAdmin;
    const platform = {
      db: {
        selectFrom: () => ({
          select: () => ({ where: () => ({ executeTakeFirst: async () => ({ id: 'store-test', modules: ['apparel'] }) }) }),
        }),
      },
    };
    services = new Map<unknown, unknown>([
      [DatabaseService, platform],
      [TenantDbService, tenants],
      [CategoriesService, new CategoriesService(tenants)],
      [SizeGuidesService, new SizeGuidesService(tenants)],
      [DeliveryService, new DeliveryService(tenants)],
      [ProductsService, new ProductsService(tenants, config, supabase)],
      [SUPABASE_ADMIN, supabase],
    ]);
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  const app = () => ({ get: (token: unknown) => services.get(token) }) as never;

  it('crea categorías, guías, entregas y productos con fotos, sin duplicar al repetir', async () => {
    await seedDemo(app(), 'poleras');
    await seedDemo(app(), 'poleras');
    const products = services.get(ProductsService) as ProductsService;
    const list = await products.list('store-test', productListQuerySchema.parse({ pageSize: 25 }));
    expect(list.total).toBe(8);
    expect(uploads).toHaveLength(16);

    const custom = (await products.list('store-test', productListQuerySchema.parse({ q: 'DEMO-06' }))).items[0];
    expect(custom).toMatchObject({ madeToOrder: true, variantCount: 8 });

    const storefront = new StorefrontService(
      services.get(TenantDbService) as TenantDbService,
      { usdBob: async () => ({ rate: 6.96 }) } as unknown as ExchangeRateService,
      { publicAssetUrl: (p: string | null) => p } as AppConfig,
    );
    const hoodie = (await storefront.products('store-test', storefrontQuerySchema.parse({ category: 'sudaderas' }))).items;
    expect(hoodie).toHaveLength(2);
    const detail = await storefront.product('store-test', hoodie[0].slug);
    expect(detail.sizeGuide?.name).toBe('Sudadera unisex');
    expect((await (services.get(DeliveryService) as DeliveryService).list('store-test')).map((m) => m.name)).toEqual([
      'Recojo en tienda (La Paz)',
      'Encomienda a otros departamentos',
    ]);
  });
});
