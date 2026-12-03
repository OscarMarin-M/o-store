import type { INestApplicationContext } from '@nestjs/common';
import {
  categoryInputSchema,
  productInputSchema,
  similarShade,
  sizeGuideInputSchema,
  updateStoreSchema,
} from '@o-stores/contracts';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CategoriesService } from '../catalog/categories.service';
import { ProductsService } from '../catalog/products.service';
import { TenantDbService } from '../catalog/tenant-db.service';
import { STORE_ASSETS_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';
import { DatabaseService } from '../database/database.service';
import { SizeGuidesService } from '../store-modules/apparel/size-guides.service';
import { StoresService } from '../stores/stores.service';

/*
 * O-store: tienda de prueba de poleras y sudaderas con emblemas sutiles en el
 * pecho izquierdo (guiños a anime, música, series y memes). Pone nombre, lema,
 * colores, logo e icono, archiva la colección anterior (DEMO-01…08) y carga la
 * nueva. Se puede repetir sin duplicar.
 */

const PRIMARY = '#8a7cf0';

interface Emblem {
  code: string;
  name: string;
  description: string;
  price: number;
  category: string;
  photo: string;
  hoodie: boolean;
  color: string;
  stock: number[];
}

const COLLECTION: Emblem[] = [
  { code: 'DEMO-11', name: 'Sudadera Anzuelo', category: 'anime', photo: 'anzuelo', hoodie: true, color: 'Negro', price: 260, stock: [3, 5, 4, 2],
    description: 'Una caña y un anzuelo, nada más. Quien sabe de cazadores, entiende.' },
  { code: 'DEMO-12', name: 'Polera Latido', category: 'musica', photo: 'latido', hoodie: false, color: 'Negro', price: 130, stock: [4, 6, 5, 3],
    description: 'Ondas de sonido a la altura del corazón. Para quienes sienten la música antes de oírla.' },
  { code: 'DEMO-13', name: 'Sudadera Del revés', category: 'series', photo: 'del-reves', hoodie: true, color: 'Negro', price: 260, stock: [2, 3, 3, 1],
    description: 'Una casa y su reflejo al otro lado. Si alguna vez apagaste la luz con miedo, ya sabes dónde estás.' },
  { code: 'DEMO-14', name: 'Polera 99 %', category: 'memes', photo: 'noventa-y-nueve', hoodie: false, color: 'Blanco', price: 120, stock: [3, 4, 4, 2],
    description: 'La barra que nunca llega al 100. Para lunes, actualizaciones y entregas finales.' },
  { code: 'DEMO-15', name: 'Sudadera Kitsune', category: 'anime', photo: 'kitsune', hoodie: true, color: 'Gris jaspe', price: 260, stock: [2, 4, 2, 0],
    description: 'Una máscara de zorro en trazo fino. Folclore, espíritus y alguna película de estudio que viste diez veces.' },
  { code: 'DEMO-16', name: 'Polera Cara B', category: 'musica', photo: 'cara-b', hoodie: false, color: 'Negro', price: 130, stock: [3, 5, 3, 2],
    description: 'Un casete, del lado B: donde estaban las canciones que de verdad importaban.' },
  { code: 'DEMO-17', name: 'Sudadera Punto azul', category: 'series', photo: 'punto-azul', hoodie: true, color: 'Azul marino', price: 260, stock: [1, 3, 2, 2],
    description: 'Un punto pequeño en una órbita. Aquí estás, en algún lugar del cosmos.' },
  { code: 'DEMO-18', name: 'Polera Onigiri', category: 'anime', photo: 'onigiri', hoodie: false, color: 'Beige', price: 120, stock: [2, 4, 3, 1],
    description: 'Un onigiri y su alga: el desayuno del protagonista antes del gran viaje.' },
  { code: 'DEMO-19', name: 'Polera Ctrl Z', category: 'memes', photo: 'ctrl-z', hoodie: false, color: 'Negro', price: 130, stock: [4, 4, 3, 2],
    description: 'Dos teclas que todos quisiéramos para la vida real.' },
];

const CATEGORIES = [
  { name: 'Anime', slug: 'anime' },
  { name: 'Música', slug: 'musica' },
  { name: 'Series', slug: 'series' },
  { name: 'Memes', slug: 'memes' },
];

const OLD_CODES = ['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05', 'DEMO-06', 'DEMO-07', 'DEMO-08'];
const SIZES = ['S', 'M', 'L', 'XL'];

export async function seedOStore(app: INestApplicationContext, slug: string): Promise<void> {
  const store = await app
    .get(DatabaseService)
    .db.selectFrom('platform.stores')
    .select(['id', 'modules'])
    .where('slug', '=', slug)
    .executeTakeFirst();
  if (!store) throw new Error(`No existe la tienda ${slug}`);
  if (!store.modules.includes('apparel')) throw new Error(`La tienda ${slug} no tiene el módulo de ropa (apparel)`);
  const storeId = store.id;
  const files = demoFolder();
  const supabase = app.get<SupabaseAdmin>(SUPABASE_ADMIN);
  const upload = async (file: string, path: string, contentType: string) => {
    const { error } = await supabase.storage
      .from(STORE_ASSETS_BUCKET)
      .upload(path, await readFile(join(files, file)), { contentType, upsert: true });
    if (error) throw new Error(`No se pudo subir ${path}: ${error.message}`);
    return path;
  };

  // Identidad: nombre, colores y logo (columnas de siempre).
  const stores = app.get(StoresService);
  const logoPath = await upload('logo.png', `${storeId}/brand/o-store-logo.png`, 'image/png');
  await stores.update(
    storeId,
    updateStoreSchema.parse({ name: 'O-store', colorPrimary: PRIMARY, colorAccent: similarShade(PRIMARY), logoPath }),
  );
  console.log('Tienda: O-store, colores y logo');

  // Lema, redes e icono: necesitan la migración platform/0005.
  try {
    const iconPath = await upload('icon.png', `${storeId}/brand/o-store-icon.png`, 'image/png');
    await stores.update(
      storeId,
      updateStoreSchema.parse({ tagline: 'Guiños para los que entienden.', instagram: 'o.store', tiktok: 'o.store', iconPath }),
    );
    console.log('Lema, redes e icono');
  } catch (error) {
    console.warn(`Lema, redes e icono sin guardar (¿falta aplicar platform/0005_store_identity.sql?): ${String(error)}`);
  }

  // Colecciones
  const categories = app.get(CategoriesService);
  const existing = await categories.list(storeId);
  const categoryId: Record<string, string> = {};
  for (const c of CATEGORIES) {
    categoryId[c.slug] = existing.find((x) => x.slug === c.slug)?.id ?? (await categories.create(storeId, categoryInputSchema.parse(c))).id;
  }

  // Guías de tallas
  const guides = app.get(SizeGuidesService);
  const guideList = await guides.list(storeId);
  const guideFor = async (name: string, rows: { size: string; values: number[] }[]) =>
    guideList.find((g) => g.name === name)?.id ??
    (
      await guides.create(
        storeId,
        sizeGuideInputSchema.parse({ name, measures: ['Ancho de pecho', 'Largo', 'Manga'], rows, note: 'Mide una prenda tuya extendida: de axila a axila y del hombro al borde.' }),
      )
    ).id;
  const teeGuide = await guideFor('Polera unisex', [
    { size: 'S', values: [48, 70, 19] },
    { size: 'M', values: [51, 72, 20] },
    { size: 'L', values: [54, 74, 21] },
    { size: 'XL', values: [57, 76, 22] },
  ]);
  const hoodieGuide = await guideFor('Sudadera unisex', [
    { size: 'S', values: [53, 66, 60] },
    { size: 'M', values: [56, 69, 62] },
    { size: 'L', values: [59, 72, 64] },
    { size: 'XL', values: [62, 75, 66] },
  ]);

  // La colección anterior se archiva (no se borra: puede haber pedidos con ella).
  const tenant = await app.get(TenantDbService).forStore(storeId);
  const products = app.get(ProductsService);
  const old = await tenant.db.selectFrom('products').select('id').where('code', 'in', OLD_CODES).where('status', '!=', 'archived').execute();
  for (const p of old) await products.setStatus(storeId, p.id, 'archived');
  if (old.length) console.log(`Archivados ${old.length} productos de la colección anterior`);

  for (const e of COLLECTION) {
    const taken = await tenant.db.selectFrom('products').select('id').where('code', '=', e.code).executeTakeFirst();
    if (taken) {
      console.log(`${e.code} ya existe`);
      continue;
    }
    const images = [
      await upload(`${e.photo}.jpg`, `${storeId}/products/o-store-${e.photo}.jpg`, 'image/jpeg'),
      await upload(`${e.photo}-detalle.jpg`, `${storeId}/products/o-store-${e.photo}-detalle.jpg`, 'image/jpeg'),
    ];
    await products.create(
      storeId,
      productInputSchema.parse({
        name: e.name,
        code: e.code,
        description: `${e.description}\n\nEmblema de unos 7 cm, bordado o estampado en el pecho izquierdo.`,
        price: e.price,
        status: 'active',
        categoryId: categoryId[e.category],
        images,
        optionNames: ['Talla', 'Color'],
        variants: SIZES.map((size, i) => ({ optionValues: [size, e.color], stock: e.stock[i] ?? 0 })),
        modules: {
          apparel: {
            garment: e.hoodie ? 'hoodie' : 'tshirt',
            fit: 'unisex',
            material: e.hoodie ? 'Felpa perchada 80 % algodón' : 'Algodón peinado 100 %',
            weightGsm: e.hoodie ? 320 : 190,
            printMethods: e.hoodie ? ['embroidery'] : ['dtf'],
            sizeGuideId: e.hoodie ? hoodieGuide : teeGuide,
            care: 'Lavar al revés con agua fría. No planchar sobre el emblema.',
          },
        },
      }),
    );
    console.log(`${e.code} ${e.name}: creado`);
  }
}

/** tools/demo/o-store del repositorio, buscando desde la carpeta actual hacia arriba. */
function demoFolder(): string {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const candidate = join(dir, 'tools', 'demo', 'o-store');
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error('No se encontró tools/demo/o-store; ejecuta el comando desde la raíz del repositorio');
}
