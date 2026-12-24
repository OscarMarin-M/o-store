import { importProductsSchema, type ImportProductsDto } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { AppConfig } from '../config/app-config';
import { createTestStore, type TestStore } from '../testing/pglite';
import { ProductImportService } from './product-import.service';
import { ProductsService } from './products.service';
import type { TenantDbService } from './tenant-db.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };

describe('importar productos (Postgres en memoria)', () => {
  let store: TestStore;
  let importer: ProductImportService;

  /** `products`: [fila, datos del producto, categoría]. */
  const run = (products: [number, object, string[]?][], dryRun = false): Promise<ImportProductsDto> =>
    importer.run(
      'store-test',
      importProductsSchema.parse({ dryRun, products: products.map(([row, product, category]) => ({ row, product, category })) }),
      user,
    );
  const statuses = (r: ImportProductsDto) => r.results.map((x) => x.status);
  const count = async (table: 'products' | 'categories' | 'stockMovements') =>
    Number((await store.tenant.db.selectFrom(table).select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    importer = new ProductImportService(tenants, new ProductsService(tenants, { supabaseUrl: 'http://x' } as unknown as AppConfig));
  }, 60_000);
  afterAll(() => store?.close());

  const kitsune = {
    name: 'Polera Kitsune',
    price: 120,
    optionNames: ['Talla', 'Color'],
    variants: [
      { optionValues: ['M', 'Negro'], stock: 4 },
      { optionValues: ['L', 'Negro'], stock: 3, price: 130 },
    ],
  };

  it('revisar no guarda nada y avisa de las categorías nuevas', async () => {
    const before = await count('products');
    const r = await run([[2, kitsune, ['Poleras', 'Anime']], [4, { name: 'Taza', price: 45, stock: 10 }, ['Tazas']]], true);
    expect(statuses(r)).toEqual(['ready', 'ready']);
    expect(r.newCategories.sort()).toEqual(['Poleras', 'Poleras › Anime', 'Tazas']);
    expect(await count('products')).toBe(before);
    expect(await count('categories')).toBe(0);
  });

  it('crea productos, variantes, categorías y el movimiento de su stock', async () => {
    const r = await run([[2, kitsune, ['Poleras', 'Anime']], [4, { name: 'Taza', price: 45, stock: 10, code: 'taza-1' }, ['Tazas']]]);
    expect(statuses(r)).toEqual(['created', 'created']);
    expect(r.results[1].code).toBe('TAZA-1');

    const rows = await store.tenant.db
      .selectFrom('products')
      .leftJoin('categories', 'categories.id', 'products.categoryId')
      .select(['products.name', 'products.status', 'products.slug', 'categories.name as category', 'products.code'])
      .where('products.name', 'in', ['Polera Kitsune', 'Taza'])
      .orderBy('products.name')
      .execute();
    expect(rows).toMatchObject([
      { name: 'Polera Kitsune', status: 'draft', category: 'Anime', code: r.results[0].code },
      { name: 'Taza', category: 'Tazas', slug: 'taza-taza-1' },
    ]);
    const variants = await store.tenant.db.selectFrom('productVariants').select(['code', 'price', 'stock', 'position']).where('code', 'like', `${r.results[0].code}-%`).orderBy('position').execute();
    expect(variants.map((v) => [v.code, v.price === null ? null : Number(v.price), v.stock])).toEqual([
      [`${r.results[0].code}-M-NEGRO`, null, 4],
      [`${r.results[0].code}-L-NEGRO`, 130, 3],
    ]);
    const moves = await store.tenant.db.selectFrom('stockMovements').select(['delta', 'stockAfter', 'variantLabel', 'note', 'createdByEmail']).where('note', '=', 'Stock inicial (importado)').orderBy('delta').execute();
    expect(moves.map((m) => [m.delta, m.stockAfter, m.variantLabel])).toEqual([[3, 3, 'L / Negro'], [4, 4, 'M / Negro'], [10, 10, null]]);
    expect(moves[0].createdByEmail).toBe(user.email);
  });

  it('repetirla no duplica nada: ni por nombre (sin tildes ni mayúsculas) ni por código', async () => {
    const before = [await count('products'), await count('categories'), await count('stockMovements')];
    const r = await run([
      [2, { ...kitsune, name: 'POLERA KITSÜNE' }, ['poleras', 'ANIME']],
      [4, { name: 'Otra taza', price: 45, code: 'TAZA-1' }, ['Tazas']],
    ]);
    expect(statuses(r)).toEqual(['exists', 'exists']);
    expect(r.results[0].message).toMatch(/^Ya está en tu tienda/);
    expect(r.results[1].message).toBe('El código TAZA-1 ya lo usa «Taza»');
    expect([await count('products'), await count('categories'), await count('stockMovements')]).toEqual(before);
  });

  it('usa las categorías que ya existen, también una subcategoría escrita sola', async () => {
    const before = await count('categories');
    const r = await run([[2, { name: 'Polera Totoro', price: 120 }, ['anime']], [3, { name: 'Llavero', price: 15 }, ['Poleras', 'Llaveros']]]);
    expect(r.newCategories).toEqual(['Poleras › Llaveros']);
    expect(await count('categories')).toBe(before + 1);
    const totoro = await store.tenant.db.selectFrom('products').innerJoin('categories', 'categories.id', 'products.categoryId').select('categories.name').where('products.name', '=', 'Polera Totoro').executeTakeFirstOrThrow();
    expect(totoro.name).toBe('Anime');
  });

  it('un lote de muchos sin código recibe códigos seguidos y saltarse uno ocupado no lo repite', async () => {
    const batch: [number, object][] = Array.from({ length: 20 }, (_, i) => [i + 2, { name: `Sticker ${i}`, price: 5, stock: 1 }]);
    const first = await run(batch.slice(0, 1));
    const [prefix, n] = (first.results[0].code as string).split('-');
    const taken = `${prefix}-${String(Number(n) + 3).padStart(4, '0')}`;
    await run([[2, { name: 'Código a mano', price: 1, code: taken }]]);
    const r = await run(batch);
    expect(statuses(r)).toEqual(['exists', ...Array(19).fill('created')]);
    const codes = r.results.map((x) => x.code);
    expect(new Set(codes).size).toBe(20);
    expect(codes).not.toContain(taken);
  });

  it('señala lo que choca con otra variante sin tumbar el resto del lote', async () => {
    const r = await run([
      [2, { name: 'Gorra', price: 60, code: 'GORRA', optionNames: ['Color'], variants: [{ optionValues: ['Azul marino'] }, { optionValues: ['Azul-marino'] }] }],
      [4, { name: 'Funda', price: 30 }],
      [5, { name: 'funda', price: 30 }],
    ]);
    expect(statuses(r)).toEqual(['error', 'created', 'error']);
    expect(r.results[0].message).toMatch(/mismo código/);
    expect(r.results[2].message).toBe('Está repetido en el archivo');
  });

  it('solo acepta lotes de hasta 50 y las reglas del formulario', () => {
    const one = { row: 2, product: { name: 'X', price: 1 } };
    expect(importProductsSchema.safeParse({ dryRun: true, products: Array(51).fill(one) }).success).toBe(false);
    const bad = importProductsSchema.safeParse({ dryRun: true, products: [{ row: 2, product: { name: '', price: -1 } }] });
    expect(bad.error?.issues.map((i) => i.path.join('.'))).toEqual(['products.0.product.name', 'products.0.product.price']);
  });
});
