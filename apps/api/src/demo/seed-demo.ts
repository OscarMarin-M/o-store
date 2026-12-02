import type { INestApplicationContext } from '@nestjs/common';
import {
  categoryInputSchema,
  deliveryMethodInputSchema,
  productInputSchema,
  sizeGuideInputSchema,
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
import { DeliveryService } from '../delivery/delivery.service';
import { SizeGuidesService } from '../store-modules/apparel/size-guides.service';

/*
 * Datos de prueba para una tienda de ropa (módulo apparel): categorías, guías de
 * tallas, formas de entrega y productos con fotos. Se puede repetir: lo que ya
 * existe (mismo nombre o código) no se duplica.
 */

const SIZES = ['S', 'M', 'L', 'XL'];

interface DemoProduct {
  code: string;
  name: string;
  description: string;
  price: number;
  category: string;
  photo: string;
  colors: string[];
  sizes?: string[];
  guide: string;
  /** Stock por variante (se repite en orden); vacío = bajo pedido. */
  stock: number[];
  apparel: Record<string, unknown>;
}

const PRODUCTS: DemoProduct[] = [
  {
    code: 'DEMO-01',
    name: 'Polera Illimani',
    description: 'El Illimani al amanecer, en tinta blanca sobre algodón negro. Estampado DTF que no se cuartea con el lavado.',
    price: 120,
    category: 'poleras',
    photo: 'illimani-negro',
    colors: ['Negro', 'Azul marino'],
    guide: 'Polera unisex',
    stock: [4, 6, 3, 1, 2, 0, 5, 2],
    apparel: { garment: 'tshirt', fit: 'unisex', material: 'Algodón peinado 100 %', weightGsm: 180, printMethods: ['dtf'], care: 'Lavar al revés con agua fría. No planchar sobre el estampado.' },
  },
  {
    code: 'DEMO-02',
    name: 'Polera Teleférico',
    description: 'Las líneas roja, amarilla y verde cruzando la ciudad. Serigrafía a tres tintas sobre gris jaspe.',
    price: 110,
    category: 'poleras',
    photo: 'teleferico-gris',
    colors: ['Gris jaspe'],
    guide: 'Polera unisex',
    stock: [3, 5, 4, 2],
    apparel: { garment: 'tshirt', fit: 'unisex', material: 'Algodón 90 %, poliéster 10 %', weightGsm: 170, printMethods: ['screen'] },
  },
  {
    code: 'DEMO-03',
    name: 'Sudadera 3640 m',
    description: 'La altura de La Paz bordada en el pecho. Sudadera con capucha y bolsillo canguro, felpa por dentro.',
    price: 260,
    category: 'sudaderas',
    photo: 'altura-marino',
    colors: ['Azul marino', 'Negro'],
    guide: 'Sudadera unisex',
    stock: [2, 3, 3, 1, 1, 2, 2, 0],
    apparel: { garment: 'hoodie', fit: 'unisex', material: 'French terry 80/20', weightGsm: 320, printMethods: ['embroidery'], care: 'Lavar al revés. Secar a la sombra.' },
  },
  {
    code: 'DEMO-04',
    name: 'Sudadera Altiplano',
    description: 'Atardecer sobre el altiplano en cinco tintas. Abrigadora para el frío de la noche paceña.',
    price: 240,
    category: 'sudaderas',
    photo: 'altiplano-negro',
    colors: ['Negro'],
    guide: 'Sudadera unisex',
    stock: [1, 4, 2, 2],
    apparel: { garment: 'hoodie', fit: 'unisex', material: 'Algodón 80 %, poliéster 20 %', weightGsm: 300, printMethods: ['dtf'] },
  },
  {
    code: 'DEMO-05',
    name: 'Polera oversize Trama andina',
    description: 'Escalones andinos en cuatro colores, en corte oversize: hombro caído y largo extra.',
    price: 140,
    category: 'poleras',
    photo: 'trama-blanco',
    colors: ['Blanco'],
    guide: 'Polera unisex',
    stock: [2, 2, 3, 1],
    apparel: { garment: 'tshirt', fit: 'oversize', material: 'Poliéster 100 % al tacto algodón', weightGsm: 190, printMethods: ['sublimation'] },
  },
  {
    code: 'DEMO-06',
    name: 'Polera con tu diseño',
    description: 'Sube tu idea y la estampamos: logos, fotos o frases. Te mandamos una prueba por WhatsApp antes de imprimir.',
    price: 150,
    category: 'personalizadas',
    photo: 'tu-diseno-blanco',
    colors: ['Blanco', 'Negro'],
    guide: 'Polera unisex',
    stock: [],
    apparel: { garment: 'tshirt', fit: 'unisex', material: 'Algodón peinado 100 %', weightGsm: 180, printMethods: ['dtf', 'vinyl'], customizable: true, printAreas: ['front', 'back'] },
  },
  {
    code: 'DEMO-07',
    name: 'Polera manga larga Halftone',
    description: 'Puntos de trama que se abren desde el centro, como una prueba de imprenta. Manga larga para las tardes frescas.',
    price: 150,
    category: 'poleras',
    photo: 'halftone-beige',
    colors: ['Beige'],
    guide: 'Polera unisex',
    stock: [0, 2, 2, 1],
    apparel: { garment: 'long_sleeve', fit: 'unisex', material: 'Algodón 100 %', weightGsm: 200, printMethods: ['screen'] },
  },
  {
    code: 'DEMO-08',
    name: 'Polera Llamita para niños',
    description: 'Una llama tranquila en azul profundo. Tela suave para la piel de los más chicos.',
    price: 80,
    category: 'poleras',
    photo: 'llamita-celeste',
    colors: ['Celeste'],
    sizes: ['4', '6', '8', '10'],
    guide: 'Polera niños',
    stock: [3, 4, 2, 2],
    apparel: { garment: 'tshirt', fit: 'kids', material: 'Algodón 100 %', weightGsm: 160, printMethods: ['dtf'] },
  },
];

const GUIDES = [
  {
    name: 'Polera unisex',
    measures: ['Ancho de pecho', 'Largo', 'Manga'],
    rows: [
      { size: 'S', values: [48, 70, 19] },
      { size: 'M', values: [51, 72, 20] },
      { size: 'L', values: [54, 74, 21] },
      { size: 'XL', values: [57, 76, 22] },
    ],
    note: 'Mide una polera tuya extendida sobre la mesa: el ancho de axila a axila y el largo desde el hombro hasta el borde.',
  },
  {
    name: 'Sudadera unisex',
    measures: ['Ancho de pecho', 'Largo', 'Manga'],
    rows: [
      { size: 'S', values: [53, 66, 60] },
      { size: 'M', values: [56, 69, 62] },
      { size: 'L', values: [59, 72, 64] },
      { size: 'XL', values: [62, 75, 66] },
    ],
    note: 'Las sudaderas vienen holgadas. Si prefieres que te quede ajustada, elige una talla menos.',
  },
  {
    name: 'Polera niños',
    measures: ['Ancho de pecho', 'Largo'],
    rows: [
      { size: '4', values: [33, 45] },
      { size: '6', values: [36, 49] },
      { size: '8', values: [39, 53] },
      { size: '10', values: [42, 57] },
    ],
    note: 'La talla es la edad aproximada. Ante la duda, elige la siguiente: crecen rápido.',
  },
];

const CATEGORIES = [
  { name: 'Poleras', slug: 'poleras' },
  { name: 'Sudaderas', slug: 'sudaderas' },
  { name: 'Personalizadas', slug: 'personalizadas' },
];

const DELIVERY = [
  {
    name: 'Recojo en tienda (La Paz)',
    type: 'pickup',
    pickupAddress: 'La Paz. Te enviamos la dirección y el horario por WhatsApp al confirmar tu pedido.',
    description: 'Listo para recoger en 1 a 2 días hábiles.',
  },
  {
    name: 'Encomienda a otros departamentos',
    type: 'delivery',
    price: 10,
    asksCity: true,
    asksCarrier: true,
    description: 'Lo llevamos a la terminal en 1 a 2 días hábiles. El flete lo pagas al recoger.',
  },
];

export async function seedDemo(app: INestApplicationContext, slug: string): Promise<void> {
  const store = await app
    .get(DatabaseService)
    .db.selectFrom('platform.stores')
    .select(['id', 'modules'])
    .where('slug', '=', slug)
    .executeTakeFirst();
  if (!store) throw new Error(`No existe la tienda ${slug}`);
  if (!store.modules.includes('apparel')) throw new Error(`La tienda ${slug} no tiene el módulo de ropa (apparel)`);
  const storeId = store.id;
  const tenant = await app.get(TenantDbService).forStore(storeId);

  // Categorías
  const categories = app.get(CategoriesService);
  const existing = await categories.list(storeId);
  const categoryId: Record<string, string> = {};
  for (const c of CATEGORIES) {
    const found = existing.find((x) => x.slug === c.slug);
    categoryId[c.slug] = found?.id ?? (await categories.create(storeId, categoryInputSchema.parse(c))).id;
  }

  // Guías de tallas
  const guides = app.get(SizeGuidesService);
  const guideList = await guides.list(storeId);
  const guideId: Record<string, string> = {};
  for (const g of GUIDES) {
    guideId[g.name] = guideList.find((x) => x.name === g.name)?.id ?? (await guides.create(storeId, sizeGuideInputSchema.parse(g))).id;
  }

  // Formas de entrega
  const delivery = app.get(DeliveryService);
  try {
    const methods = await delivery.list(storeId);
    for (const m of DELIVERY) {
      if (!methods.some((x) => x.name === m.name)) await delivery.create(storeId, deliveryMethodInputSchema.parse(m));
    }
  } catch (error) {
    // Sin la migración de encomienda (0006) no se pueden crear; el resto sigue.
    console.warn(`Formas de entrega sin crear (¿falta aplicar tenant/base/0006_carrier.sql?): ${String(error)}`);
  }

  // Productos con fotos
  const supabase = app.get<SupabaseAdmin>(SUPABASE_ADMIN);
  const products = app.get(ProductsService);
  const photos = demoPhotos();
  for (const p of PRODUCTS) {
    const taken = await tenant.db.selectFrom('products').select('id').where('code', '=', p.code).executeTakeFirst();
    if (taken) {
      console.log(`${p.code} ya existe`);
      continue;
    }
    const images: string[] = [];
    for (const suffix of ['', '-detalle']) {
      const path = `${storeId}/products/demo-${p.photo}${suffix}.png`;
      const { error } = await supabase.storage
        .from(STORE_ASSETS_BUCKET)
        .upload(path, await readFile(join(photos, `${p.photo}${suffix}.png`)), { contentType: 'image/png', upsert: true });
      if (error) throw new Error(`No se pudo subir ${path}: ${error.message}`);
      images.push(path);
    }
    const sizes = p.sizes ?? SIZES;
    const combos = p.colors.flatMap((color) => sizes.map((size) => [size, color]));
    const madeToOrder = p.stock.length === 0;
    await products.create(
      storeId,
      productInputSchema.parse({
        name: p.name,
        code: p.code,
        description: p.description,
        price: p.price,
        status: 'active',
        categoryId: categoryId[p.category],
        images,
        madeToOrder,
        optionNames: ['Talla', 'Color'],
        variants: combos.map((values, i) => ({ optionValues: values, stock: madeToOrder ? 0 : (p.stock[i % p.stock.length] ?? 0) })),
        modules: { apparel: { ...p.apparel, sizeGuideId: guideId[p.guide] } },
      }),
    );
    console.log(`${p.code} ${p.name}: creado`);
  }
}

/** tools/demo/poleras del repositorio, buscando desde la carpeta actual hacia arriba. */
function demoPhotos(): string {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const candidate = join(dir, 'tools', 'demo', 'poleras');
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error('No se encontró tools/demo/poleras; ejecuta el comando desde la raíz del repositorio');
}
