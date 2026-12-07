import { NotFoundException } from '@nestjs/common';
import {
  categoryInputSchema,
  productInputSchema,
  sizeGuideInputSchema,
  storefrontQuerySchema,
} from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CategoriesService } from '../catalog/categories.service';
import type { ExchangeRateService } from '../catalog/exchange-rate.service';
import { ProductsService } from '../catalog/products.service';
import type { TenantDbService } from '../catalog/tenant-db.service';
import type { AppConfig } from '../config/app-config';
import type { SupabaseAdmin } from '../database/database.module';
import { SizeGuidesService } from '../store-modules/apparel/size-guides.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { StorefrontService } from './storefront.service';

const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const rates = { usdBob: async () => ({ rate: 7 }) } as unknown as ExchangeRateService;
const storeId = 'store-test';
const img = (n: string) => `${storeId}/products/${n}.webp`;

describe('catálogo público (Postgres en memoria)', () => {
  let store: TestStore;
  let storefront: StorefrontService;

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    const products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    const categories = new CategoriesService(tenants);
    storefront = new StorefrontService(tenants, rates, config);

    const ropa = await categories.create(storeId, categoryInputSchema.parse({ name: 'Anime' }));
    const sub = await categories.create(storeId, categoryInputSchema.parse({ name: 'Naruto', parentId: ropa.id }));
    const guide = await new SizeGuidesService(tenants).create(
      storeId,
      sizeGuideInputSchema.parse({ name: 'Unisex', measures: ['Ancho'], rows: [{ size: 'M', values: [52] }] }),
    );
    // Precios en BOB: 100, 70 (10 USD × 7), 150-180 (variantes), 50 (agotada) y una en borrador.
    await products.create(storeId, productInputSchema.parse({ name: 'Polera Akatsuki', price: 100, stock: 4, status: 'active', categoryId: sub.id, images: [img('a'), img('b')] }));
    await products.create(storeId, productInputSchema.parse({ name: 'Gorra importada', price: 10, priceCurrency: 'USD', stock: 1, status: 'active' }));
    await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Sudadera Konoha',
        price: 150,
        status: 'active',
        categoryId: ropa.id,
        optionNames: ['Talla'],
        variants: [
          { optionValues: ['M'], stock: 2 },
          { optionValues: ['XL'], stock: 0, price: 180 },
        ],
        modules: { apparel: { garment: 'hoodie', fit: 'unisex', weightGsm: 320, printMethods: ['dtf', 'embroidery'], sizeGuideId: guide.id } },
      }),
    );
    await products.create(storeId, productInputSchema.parse({ name: 'Taza agotada', price: 50, stock: 0, status: 'active' }));
    await products.create(storeId, productInputSchema.parse({ name: 'Secreto en borrador', price: 1, stock: 9 }));
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  it('pagina por cursor sin repetir ni perder productos y oculta los borradores', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await storefront.products(storeId, storefrontQuerySchema.parse({ limit: 2, cursor }));
      seen.push(...page.items.map((p) => p.name));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
    expect(seen).not.toContain('Secreto en borrador');
  });

  it('ordena por precio en bolivianos, con los dólares convertidos', async () => {
    const names = async (sort: string) => {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await storefront.products(storeId, storefrontQuerySchema.parse({ sort, limit: 3, cursor }));
        out.push(...page.items.map((p) => `${p.name} ${p.priceFrom}-${p.priceTo}`));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return out;
    };
    expect(await names('price_asc')).toEqual([
      'Taza agotada 50-50',
      'Gorra importada 70-70',
      'Polera Akatsuki 100-100',
      'Sudadera Konoha 150-180',
    ]);
    expect((await names('price_desc'))[0]).toBe('Sudadera Konoha 150-180');
  });

  it('filtra por categoría (con subcategorías), búsqueda y datos del módulo', async () => {
    const byCategory = await storefront.products(storeId, storefrontQuerySchema.parse({ category: 'anime', sort: 'name' }));
    expect(byCategory.items.map((p) => p.name)).toEqual(['Polera Akatsuki', 'Sudadera Konoha']);
    const search = await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'konoha' }));
    expect(search.items).toHaveLength(1);
    const hoodies = await storefront.products(storeId, storefrontQuerySchema.parse({}), { 'apparel.garment': 'hoodie' });
    expect(hoodies.items.map((p) => p.name)).toEqual(['Sudadera Konoha']);
    const card = (await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'akatsuki' }))).items[0];
    expect(card).toMatchObject({ coverUrl: `https://cdn/${img('a')}`, hoverUrl: `https://cdn/${img('b')}`, available: true });
    const taza = (await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'taza' }))).items[0];
    expect(taza.available).toBe(false);
  });

  it('ficha: variantes con disponibilidad, datos legibles y guía de tallas', async () => {
    const p = await storefront.product(storeId, (await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'konoha' }))).items[0].slug);
    expect(p.variants.map((v) => [v.optionValues[0], v.priceBob, v.available, v.fewLeft])).toEqual([
      ['M', 150, true, 2],
      ['XL', 180, false, null],
    ]);
    expect(p.details.map((d) => `${d.label}: ${d.text}`)).toEqual([
      'Tipo de prenda: Sudadera con capucha',
      'Corte: Unisex',
      'Gramaje: 320 g/m²',
      'Técnicas de estampado: DTF, Bordado',
    ]);
    expect(p.sizeGuide).toMatchObject({ name: 'Unisex', measures: ['Ancho'] });
    expect(p.category).toEqual({ name: 'Anime', slug: 'anime', parent: null });

    const gorra = (await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'gorra' }))).items[0];
    expect(await storefront.product(storeId, gorra.slug)).toMatchObject({ priceBob: 70, price: 10, currency: 'USD', fewLeft: 1 });
  });

  it('fotos por color: se guardan limpias y la ficha las da alineadas con sus fotos', async () => {
    const tenants = store.tenants as unknown as TenantDbService;
    const created = await new ProductsService(tenants, config, {} as SupabaseAdmin).create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Pergamino',
        price: 160,
        madeToOrder: true,
        status: 'active',
        images: [img('negro'), img('oliva'), img('original')],
        imageValues: {
          [img('negro')]: 'Negro',
          [img('oliva')]: 'Oliva',
          // Sobran: una foto que no está y un color sin variantes.
          [img('borrada')]: 'Negro',
          [img('original')]: 'Rosa',
        },
        optionNames: ['Color', 'Talla'],
        variants: ['Negro', 'Oliva'].flatMap((color) => ['M', 'L'].map((size) => ({ optionValues: [color, size] }))),
      }),
    );
    expect(created.imageValues).toEqual({ [img('negro')]: 'Negro', [img('oliva')]: 'Oliva' });

    const p = await storefront.product(storeId, created.slug);
    expect(p.images).toEqual([`https://cdn/${img('negro')}`, `https://cdn/${img('oliva')}`, `https://cdn/${img('original')}`]);
    expect(p.imageValues).toEqual(['Negro', 'Oliva', null]);
  });

  it('un borrador no tiene ficha pública', async () => {
    const slug = (await store.tenant.db.selectFrom('products').select('slug').where('status', '=', 'draft').executeTakeFirstOrThrow()).slug;
    await expect(storefront.product(storeId, slug)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('renombrar cambia la dirección y la vieja sigue llevando al producto', async () => {
    const products = new ProductsService(store.tenants as unknown as TenantDbService, config, {} as SupabaseAdmin);
    const input = { name: 'gemini-generated-image-xyz', price: 80, stock: 2, status: 'active' as const };
    const created = await products.create(storeId, productInputSchema.parse(input));
    const renamed = await products.update(storeId, created.id, productInputSchema.parse({ ...input, name: 'Gon full power', code: created.code }));
    expect(renamed.slug).toBe(`gon-full-power-${created.code.toLowerCase()}`);

    expect((await storefront.product(storeId, renamed.slug)).name).toBe('Gon full power');
    // El enlace viejo da el producto con su dirección nueva (la tienda redirige).
    expect((await storefront.product(storeId, created.slug)).slug).toBe(renamed.slug);
    // Un código que solo coincide en parte no vale.
    await expect(storefront.product(storeId, `otro-${created.code.toLowerCase()}9`)).rejects.toBeInstanceOf(NotFoundException);

    // Productos guardados con la dirección vieja: --refresh-slugs los pone al día.
    await store.tenant.db.updateTable('products').set({ slug: created.slug }).where('id', '=', created.id).execute();
    expect(await products.refreshSlugs(storeId)).toBe(1);
    expect(await products.refreshSlugs(storeId)).toBe(0);
  });

  it('ofertas: «precio antes» en bolivianos, solo si es mayor, y filtro «en oferta»', async () => {
    const products = new ProductsService(store.tenants as unknown as TenantDbService, config, {} as SupabaseAdmin);
    const sale = await products.create(storeId, productInputSchema.parse({ name: 'Polera rebajada', price: 10, compareAtPrice: 13, priceCurrency: 'USD', stock: 3, status: 'active' }));
    expect(sale.compareAtPrice).toBe(13);

    const page = await storefront.products(storeId, storefrontQuerySchema.parse({ sale: 'true' }));
    expect(page.items.map((p) => p.name)).toEqual(['Polera rebajada']);
    expect(page.items[0].compareAtBob).toBe(91);
    expect((await storefront.product(storeId, sale.slug)).compareAtBob).toBe(91);
    // Sin oferta, null en la lista.
    const all = await storefront.products(storeId, storefrontQuerySchema.parse({ q: 'akatsuki' }));
    expect(all.items[0].compareAtBob).toBeNull();

    // Al guardar, debe superar el precio de cada variante.
    const parsed = productInputSchema.safeParse({
      name: 'X', price: 10, compareAtPrice: 12, optionNames: ['Talla'],
      variants: [{ optionValues: ['M'] }, { optionValues: ['L'], price: 12 }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path).toEqual(['compareAtPrice']);
  });

  it('categorías con productos publicados, contando subcategorías', async () => {
    const list = await storefront.categories(storeId);
    expect(list.map((c) => [c.name, c.productCount])).toEqual([
      ['Anime', 2],
      ['Naruto', 1],
    ]);
  });
});
