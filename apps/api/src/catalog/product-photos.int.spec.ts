import { BadRequestException } from '@nestjs/common';
import { productInputSchema, productListQuerySchema } from '@o-stores/contracts';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/app-config';
import type { SupabaseAdmin } from '../database/database.module';
import { createTestStore, type TestStore } from '../testing/pglite';
import { ProductPhotosService, resize } from './product-photos.service';
import { ProductsService } from './products.service';
import type { TenantDbService } from './tenant-db.service';

/* Fotos de producto con un Storage en memoria y la base real (PGlite). */

// Convierte fotos de verdad: en el CI, con otras pruebas a la vez, los 5 s de Vitest no siempre alcanzan.
vi.setConfig({ testTimeout: 30_000 });

const storeId = 'store-test';
const ID = '11111111-1111-4111-8111-111111111111';
const config = { publicAssetUrl: (path: string | null) => (path ? `https://cdn/${path}` : null) } as unknown as AppConfig;
const jpg = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#8a7cf0' } }).jpeg().toBuffer();
const size = async (b: Buffer) => {
  const m = await sharp(b).metadata();
  return [m.format, m.width, m.height];
};

class FakeStorage {
  readonly files = new Map<string, { body: Buffer; contentType?: string; cacheControl?: string }>();
  /** Descargas a la vez: la mayor que hubo. */
  peak = 0;
  /** Algo que pasa mientras se descarga una foto. */
  meanwhile: () => Promise<unknown> = async () => undefined;
  private open = 0;
  readonly client = {
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({ data: { path, signedUrl: `https://subir/${path}` }, error: null }),
        download: async (path: string) => {
          this.peak = Math.max(this.peak, ++this.open);
          await new Promise((ok) => setTimeout(ok, 5));
          await this.meanwhile();
          this.open--;
          const file = this.files.get(path);
          return file
            ? { data: new Blob([new Uint8Array(file.body)]), error: null }
            : { data: null, error: { status: 404, statusCode: '404', message: 'Object not found' } };
        },
        upload: async (path: string, body: Buffer, options: { contentType: string; cacheControl: string }) => {
          this.files.set(path, { body, ...options });
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          for (const p of paths) this.files.delete(p);
          return { data: [], error: null };
        },
      }),
    },
  } as unknown as SupabaseAdmin;
}

describe('versiones de una foto', () => {
  it('una por ancho, en WebP y sin agrandar la que es pequeña', async () => {
    const big = await resize(await jpg(2400, 3000));
    expect(big.type).toBe('image/jpeg');
    expect(await Promise.all(big.versions.map(size))).toEqual([['webp', 640, 800], ['webp', 1200, 1500], ['webp', 2000, 2500]]);
    const small = await resize(await jpg(700, 700));
    expect((await Promise.all(small.versions.map(size))).map((s) => s[1])).toEqual([640, 700, 700]);
  });

  it('endereza la foto del celular y conserva el fondo transparente', async () => {
    const sideways = await sharp(await jpg(1000, 600)).withMetadata({ orientation: 6 }).toBuffer();
    expect(await size((await resize(sideways)).versions[0])).toEqual(['webp', 600, 1000]);
    const emblem = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    expect((await sharp((await resize(emblem)).versions[0]).metadata()).hasAlpha).toBe(true);
  });

  it('explica qué pasa con un archivo que no sirve', async () => {
    await expect(resize(Buffer.from('no soy una foto'))).rejects.toThrow('No se pudo abrir la foto');
    await expect(resize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).rejects.toThrow('No se pudo abrir la foto');
    await expect(resize(await jpg(8000, 6500))).rejects.toThrow('demasiados píxeles');
  });
});

describe('fotos de producto (Postgres en memoria)', () => {
  let store: TestStore;
  let products: ProductsService;
  let storage: FakeStorage;
  let photos: ProductPhotosService;

  beforeAll(async () => {
    store = await createTestStore();
    products = new ProductsService(store.tenants as unknown as TenantDbService, config);
  }, 60_000);
  afterAll(async () => {
    await store?.close();
  });
  beforeEach(() => {
    storage = new FakeStorage();
    photos = new ProductPhotosService(store.tenants as unknown as TenantDbService, storage.client);
  });

  it('una subida acaba en la carpeta de productos: original intacto, tres versiones y nada de paso', async () => {
    const { path } = await photos.createUpload(storeId, 'jpg');
    expect(path).toMatch(new RegExp(`^${storeId}/uploads/[0-9a-f-]{36}\\.jpg$`));
    const original = await jpg(1200, 1500);
    storage.files.set(path, { body: original });

    const ready = await photos.finishUpload(storeId, path);
    const base = path.replace('/uploads/', '/products/').replace('.jpg', '-r1');
    expect(ready.path).toBe(`${base}.jpg`);
    expect([...storage.files.keys()].sort()).toEqual([`${base}.1200.webp`, `${base}.2000.webp`, `${base}.640.webp`, `${base}.jpg`]);
    expect(storage.files.get(ready.path)).toMatchObject({ contentType: 'image/jpeg', cacheControl: '31536000' });
    expect(storage.files.get(ready.path)?.body.equals(original)).toBe(true);
  });

  it('solo termina subidas de su tienda que existan', async () => {
    for (const path of [`otra/uploads/${ID}.jpg`, `${storeId}/products/${ID}.jpg`, `${storeId}/uploads/../products/a.jpg`, `${storeId}/uploads/${ID}.svg`]) {
      await expect(photos.finishUpload(storeId, path)).rejects.toThrow(BadRequestException);
    }
    await expect(photos.finishUpload(storeId, `${storeId}/uploads/${ID}.jpg`)).rejects.toThrow('No encontramos la foto');
    expect(storage.files.size).toBe(0);
  });

  it('un archivo que no es una foto no llega a la carpeta de productos', async () => {
    const path = `${storeId}/uploads/${ID}.jpg`;
    storage.files.set(path, { body: Buffer.from('<html>') });
    await expect(photos.finishUpload(storeId, path)).rejects.toThrow('No se pudo abrir');
    expect([...storage.files.keys()]).toEqual([path]);
  });

  it('muchas a la vez se procesan de dos en dos, y una que falla no atasca las demás', async () => {
    const paths = Array.from({ length: 7 }, (_, i) => `${storeId}/uploads/${ID.slice(0, -1)}${i}.jpg`);
    for (const p of paths.slice(1)) storage.files.set(p, { body: await jpg(100, 100) });
    const results = await Promise.allSettled(paths.map((p) => photos.finishUpload(storeId, p)));
    expect(results.map((r) => r.status)).toEqual(['rejected', ...Array(6).fill('fulfilled')]);
    expect(storage.peak).toBe(2);
  });

  it('si alguien cambia las fotos mientras se preparan, mandan las suyas', async () => {
    const [one, two] = ['uno.jpg', 'dos.jpg'].map((n) => `${storeId}/products/${n}`);
    for (const p of [one, two]) storage.files.set(p, { body: await jpg(100, 100) });
    const product = await products.create(storeId, productInputSchema.parse({ name: 'Polera Condoriri', price: 100, images: [one], stock: 1 }));
    storage.meanwhile = () => store.tenant.db.updateTable('products').set({ images: [two] }).where('id', '=', product.id).execute();
    expect(await photos.prepareExisting(storeId)).toMatchObject({ photos: 1, products: 0 });
    expect((await products.get(storeId, product.id)).images[0].path).toBe(two);
    await store.tenant.db.deleteFrom('products').where('id', '=', product.id).execute();
  });

  it('prepara las fotos que ya había, conserva el color de cada una y se puede repetir', async () => {
    const [front, back, lost] = ['frente.jpg', 'espalda.png', 'perdida.jpg'].map((n) => `${storeId}/products/${n}`);
    storage.files.set(front, { body: await jpg(900, 1125) });
    storage.files.set(back, { body: await sharp(await jpg(600, 600)).png().toBuffer() });
    const input = (name: string, images: string[], extra = {}) => productInputSchema.parse({ name, price: 100, status: 'active', images, ...extra });
    const a = await products.create(
      storeId,
      input('Polera Sajama', [front, back, lost], {
        optionNames: ['Color'],
        variants: [{ optionValues: ['Negro'], stock: 1 }, { optionValues: ['Azul'], stock: 1 }],
        imageValues: { [front]: 'Negro', [back]: 'Azul' },
      }),
    );
    const b = await products.create(storeId, input('Polera Illimani', [front], { stock: 1 }));

    expect(await photos.prepareExisting(storeId)).toEqual({ photos: 2, products: 2, missing: [lost] });
    const [front1, back1] = [`${storeId}/products/frente-r1.jpg`, `${storeId}/products/espalda-r1.png`];
    const saved = await products.get(storeId, a.id);
    expect(saved.images.map((i) => i.path)).toEqual([front1, back1, lost]);
    expect(saved.imageValues).toEqual({ [front1]: 'Negro', [back1]: 'Azul' });
    expect((await products.get(storeId, b.id)).images[0].path).toBe(front1);
    // La foto vieja sigue ahí para carritos y enlaces ya compartidos.
    expect(storage.files.has(front)).toBe(true);
    expect(storage.files.has(`${storeId}/products/frente-r1.640.webp`)).toBe(true);
    expect(await photos.prepareExisting(storeId)).toMatchObject({ photos: 0, products: 0 });

    // Las listas del admin ya piden la versión pequeña.
    const list = await products.list(storeId, productListQuerySchema.parse({}), {});
    expect(list.items.map((p) => p.coverUrl)).toEqual([`https://cdn/${front1.replace('.jpg', '.640.webp')}`, `https://cdn/${front1.replace('.jpg', '.640.webp')}`]);
  });
});
