import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  FEW_LEFT,
  activeModules,
  fieldApplies,
  optionLabel,
  type CursorPage,
  type ModuleFilterValues,
  type ProductCardDto,
  type PublicCategoryDto,
  type PublicModuleFieldDto,
  type PublicProductDto,
  type ProductModules,
  type SizeGuideRow,
  type StorefrontQuery,
  type StorefrontSort,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type RawBuilder } from 'kysely';
import { ExchangeRateService } from '../catalog/exchange-rate.service';
import { TenantDbService } from '../catalog/tenant-db.service';
import { AppConfig } from '../config/app-config';
import { searchTerm } from '../customers/customers.service';
import type { TenantDB } from '../database/types';
import { todayInLaPaz } from '../common/today';
import { categoryPaths, loadRules } from '../promotions/promotion-data';
import { fits } from '../promotions/promotion-engine';
import { loadModuleData, moduleFilterConditions } from '../store-modules/module-data';

type Db = QueryCreator<TenantDB>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

/** Lo que el cursor recuerda del último producto de la página. */
interface Cursor {
  /** Valor de la columna de orden (fecha ISO, precio o nombre). */
  v: string | number;
  id: string;
}

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (typeof c.id === 'string' && (typeof c.v === 'string' || typeof c.v === 'number')) return c;
  } catch {
    // Cae abajo.
  }
  throw new BadRequestException('El enlace de la página no es válido; vuelve a cargar el catálogo');
}

/** Catálogo de la tienda pública: solo productos publicados de tiendas habilitadas. */
@Injectable()
export class StorefrontService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly rates: ExchangeRateService,
    private readonly config: AppConfig,
  ) {}

  async products(
    storeId: string,
    query: StorefrontQuery,
    filters: ModuleFilterValues = {},
  ): Promise<CursorPage<ProductCardDto>> {
    const { db, schema, modules } = await this.tenants.forStore(storeId, { public: true });
    const rate = (await this.rates.usdBob()).rate;
    const variants = sql.table(`${schema}.product_variants`);
    // Precios en BOB: los de dólares, al tipo del día.
    const factor = sql`(case when ${sql.ref('p.price_currency')} = 'USD' then ${rate}::numeric else 1 end)`;
    const priceFrom = sql<string>`round(coalesce((select min(coalesce(v.price, p.price)) from ${variants} v where v.product_id = p.id), p.price) * ${factor}, 2)`;
    const priceTo = sql<string>`round(coalesce((select max(coalesce(v.price, p.price)) from ${variants} v where v.product_id = p.id), p.price) * ${factor}, 2)`;
    const available = sql<boolean>`(p.made_to_order or coalesce((select sum(v.stock) from ${variants} v where v.product_id = p.id), p.stock) > 0)`;

    let q = db.selectFrom('products as p').where('p.status', '=', 'active');
    if (query.q) {
      q = q.where(sql<boolean>`${sql.id(schema, 'search_text')}(${sql.ref('p.name')} || ' ' || ${sql.ref('p.code')}) like ${searchTerm(schema, query.q)}`);
    }
    if (query.category) {
      const category = await db.selectFrom('categories').select('id').where('slug', '=', query.category).executeTakeFirst();
      if (!category) return { items: [], nextCursor: null };
      q = q.where((eb) =>
        eb.or([
          eb('p.categoryId', '=', category.id),
          eb('p.categoryId', 'in', eb.selectFrom('categories').select('id').where('parentId', '=', category.id)),
        ]),
      );
    }
    if (query.sale) q = q.where('p.compareAtPrice', 'is not', null);
    for (const condition of moduleFilterConditions(schema, modules, filters, 'p.id')) {
      q = q.where(condition);
    }

    const { column, dir } = sortSpec(query.sort, priceFrom);
    const cursor = decodeCursor(query.cursor);
    if (cursor) {
      const op = sql.raw(dir === 'asc' ? '>' : '<');
      q = q.where(sql<boolean>`(${column}, ${sql.ref('p.id')}) ${op} (${cursor.v}, ${cursor.id}::uuid)`);
    }
    const rows = await q
      .select(['p.id', 'p.slug', 'p.name', 'p.images', 'p.categoryId', 'p.createdAt'])
      .select([priceFrom.as('priceFrom'), priceTo.as('priceTo'), available.as('available'), sql<string>`${column}`.as('sortValue')])
      .select(sql<string | null>`round(${sql.ref('p.compare_at_price')} * ${factor}, 2)`.as('compareAtBob'))
      .orderBy(sql`${column} ${sql.raw(dir)}`)
      .orderBy('p.id', dir)
      .limit(query.limit + 1)
      .execute();

    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const sortValue = (r: (typeof rows)[number]) =>
      query.sort === 'new' ? new Date(r.sortValue as unknown as Date).toISOString() : query.sort === 'name' ? String(r.sortValue) : Number(r.sortValue);
    return {
      items: page.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        priceFrom: Number(r.priceFrom),
        priceTo: Number(r.priceTo),
        compareAtBob: onSale(r.compareAtBob, Number(r.priceTo)),
        coverUrl: this.config.publicAssetUrl(r.images[0] ?? null),
        hoverUrl: this.config.publicAssetUrl(r.images[1] ?? null),
        available: r.available,
        categoryId: r.categoryId,
      })),
      nextCursor: rows.length > query.limit && last ? encodeCursor({ v: sortValue(last), id: last.id }) : null,
    };
  }

  async product(storeId: string, slug: string): Promise<PublicProductDto> {
    const { db, modules } = await this.tenants.forStore(storeId, { public: true });
    const p =
      (await db.selectFrom('products').selectAll().where('slug', '=', slug).where('status', '=', 'active').executeTakeFirst()) ??
      // Dirección vieja (el producto se renombró): termina en el código, que sigue
      // siendo el mismo. La tienda ve otro slug en la respuesta y redirige.
      (await db
        .selectFrom('products')
        .selectAll()
        .where('status', '=', 'active')
        .where(sql<boolean>`right(${slug}, length(code) + 1) = '-' || lower(code)`)
        .orderBy(sql`length(code)`, 'desc')
        .executeTakeFirst());
    if (!p) throw new NotFoundException('Este producto no existe o ya no está a la venta');

    const [variants, category, moduleData, rate, promotions] = await Promise.all([
      db.selectFrom('productVariants').selectAll().where('productId', '=', p.id).orderBy('position').execute(),
      p.categoryId ? this.category(db, p.categoryId) : Promise.resolve(null),
      loadModuleData(db as unknown as AnyDb, modules, p.id),
      p.priceCurrency === 'USD' ? this.rates.usdBob().then((r) => r.rate) : Promise.resolve(1),
      promotionsWith(db, p),
    ]);
    const bob = (price: number) => Math.round(price * rate * 100) / 100;
    const few = (stock: number) => (stock > 0 && stock <= FEW_LEFT ? stock : null);
    const base = Number(p.price);

    return {
      id: p.id,
      slug: p.slug,
      code: p.code,
      name: p.name,
      description: p.description,
      ...this.publicImages(p.images, p.imageValues as Record<string, string>),
      priceBob: bob(base),
      price: base,
      compareAtBob: onSale(p.compareAtPrice === null ? null : bob(Number(p.compareAtPrice)), Math.max(bob(base), ...variants.map((v) => bob(v.price === null ? base : Number(v.price))))),
      currency: p.priceCurrency,
      optionNames: p.optionNames,
      variants: variants.map((v) => ({
        id: v.id,
        optionValues: v.optionValues,
        priceBob: bob(v.price === null ? base : Number(v.price)),
        available: p.madeToOrder || v.stock > 0,
        fewLeft: p.madeToOrder ? null : few(v.stock),
      })),
      available: p.madeToOrder || (p.optionNames.length ? variants.some((v) => v.stock > 0) : p.stock > 0),
      fewLeft: p.madeToOrder || p.optionNames.length ? null : few(p.stock),
      madeToOrder: p.madeToOrder,
      category,
      details: details(modules, moduleData),
      modules: moduleData,
      sizeGuide: await this.sizeGuide(db, moduleData),
      promotions,
    };
  }

  async categories(storeId: string): Promise<PublicCategoryDto[]> {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    const rows = await db
      .selectFrom('categories as c')
      .select(['c.id', 'c.name', 'c.slug', 'c.parentId'])
      .select((eb) =>
        eb
          .selectFrom('products as p')
          .where('p.status', '=', 'active')
          .where((w) =>
            w.or([
              w('p.categoryId', '=', w.ref('c.id')),
              w('p.categoryId', 'in', w.selectFrom('categories as s').select('s.id').whereRef('s.parentId', '=', 'c.id')),
            ]),
          )
          .select(eb.fn.countAll().as('n'))
          .as('productCount'),
      )
      .orderBy('c.position')
      .orderBy('c.name')
      .execute();
    return rows.map((r) => ({ ...r, productCount: Number(r.productCount ?? 0) }));
  }

  // ---- Interno ----

  /** URLs públicas de las fotos con el color (valor de la opción de fotos) de cada una. */
  private publicImages(paths: string[], values: Record<string, string>): Pick<PublicProductDto, 'images' | 'imageValues'> {
    const images: string[] = [];
    const imageValues: (string | null)[] = [];
    for (const path of paths) {
      const url = this.config.publicAssetUrl(path);
      if (!url) continue;
      images.push(url);
      imageValues.push(values[path] ?? null);
    }
    return { images, imageValues };
  }

  private async category(db: Db, id: string): Promise<PublicProductDto['category']> {
    const c = await db.selectFrom('categories').select(['name', 'slug', 'parentId']).where('id', '=', id).executeTakeFirst();
    if (!c) return null;
    const parent = c.parentId
      ? await db.selectFrom('categories').select(['name', 'slug']).where('id', '=', c.parentId).executeTakeFirst()
      : undefined;
    return { name: c.name, slug: c.slug, parent: parent ?? null };
  }

  private async sizeGuide(db: Db, data: ProductModules): Promise<PublicProductDto['sizeGuide']> {
    const id = data.apparel?.['sizeGuideId'];
    if (typeof id !== 'string') return null;
    const g = await (db as unknown as AnyDb)
      .selectFrom('apparel_size_guides')
      .select(['name', 'measures', 'rows', 'note'])
      .where('id', '=', id)
      .executeTakeFirst();
    return g ? { name: g.name, measures: g.measures, rows: g.rows as SizeGuideRow[], note: g.note } : null;
  }
}

function sortSpec(sort: StorefrontSort, priceFrom: RawBuilder<string>): { column: RawBuilder<unknown>; dir: 'asc' | 'desc' } {
  switch (sort) {
    case 'price_asc':
      return { column: priceFrom, dir: 'asc' };
    case 'price_desc':
      return { column: priceFrom, dir: 'desc' };
    case 'name':
      return { column: sql`lower(${sql.ref('p.name')})`, dir: 'asc' };
    default:
      return { column: sql`${sql.ref('p.created_at')}`, dir: 'desc' };
  }
}

/** Promociones de hoy en las que entra el producto. */
async function promotionsWith(db: Db, p: { id: string; categoryId: string | null }): Promise<PublicProductDto['promotions']> {
  const rules = await loadRules(db, todayInLaPaz());
  if (!rules.length) return [];
  const line = { productId: p.id, categoryIds: (await categoryPaths(db))(p.categoryId) };
  return rules.filter((r) => r.groups.some((g) => fits(g, line))).map(({ name, endsOn }) => ({ name, endsOn }));
}

/** Datos de módulos con valor, como texto: "Corte: Unisex", "Gramaje: 180 g/m²". */
function details(modules: readonly string[], data: ProductModules): PublicModuleFieldDto[] {
  const out: PublicModuleFieldDto[] = [];
  for (const def of activeModules(modules)) {
    const values = data[def.id as keyof ProductModules];
    if (!values) continue;
    for (const field of def.fields) {
      if (!fieldApplies(field, values)) continue;
      const value = values[field.key];
      let text: string | null = null;
      switch (field.type) {
        case 'select':
          text = typeof value === 'string' ? optionLabel(field, value) : null;
          break;
        case 'multiselect':
          text = Array.isArray(value) && value.length ? value.map((v) => optionLabel(field, v)).join(', ') : null;
          break;
        case 'boolean':
          text = value === true ? 'Sí' : null;
          break;
        case 'number':
          text = typeof value === 'number' ? `${value}${field.unit ? ` ${field.unit}` : ''}` : null;
          break;
        case 'text':
        case 'longtext':
          text = typeof value === 'string' && value ? value : null;
          break;
        default:
          // Las referencias (guía de tallas) se muestran aparte.
          text = null;
      }
      if (text) out.push({ key: `${def.id}.${field.key}`, label: field.label, text });
    }
  }
  return out;
}

/**
 * «Precio antes» en BOB si de verdad es una oferta (mayor que el precio más
 * alto del producto); la API ya lo exige al guardar, esto cubre datos viejos.
 */
function onSale(compareAtBob: string | number | null, highestBob: number): number | null {
  const value = compareAtBob === null ? null : Number(compareAtBob);
  return value !== null && value > highestBob ? value : null;
}
