import { ConflictException, Injectable } from '@nestjs/common';
import {
  productSlug,
  slugify,
  variantCode,
  type ImportProductInput,
  type ImportProductsDto,
  type ImportProductsInput,
  type ImportResultDto,
} from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { isUniqueViolation } from '../common/pg-errors';
import type { TenantDB } from '../database/types';
import { recordStock, type StockChange } from '../inventory/stock-ledger';
import { checkModules, saveModuleData } from '../store-modules/module-data';
import { ProductsService, productValues } from './products.service';
import { TenantDbService } from './tenant-db.service';

type Db = QueryCreator<TenantDB>;

/** Compara nombres como los ve una persona: sin mayúsculas, tildes ni espacios de más. */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const pathKey = (path: string[]) => path.map(plain).join('\u0000');

interface Category {
  id: string;
  name: string;
  parentId: string | null;
}

interface Review {
  results: ImportResultDto[];
  ready: ImportProductInput[];
}

/**
 * Guarda de una vez un lote de productos leídos de una hoja. Lo que ya existe se
 * salta, así repetir la importación (o pulsar dos veces) no duplica nada.
 */
@Injectable()
export class ProductImportService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly products: ProductsService,
  ) {}

  async run(storeId: string, input: ImportProductsInput, actor: AuthUser): Promise<ImportProductsDto> {
    const tenant = await this.tenants.forStore(storeId);
    for (const { product } of input.products) {
      this.products.checkImages(storeId, product.images);
      checkModules(tenant.modules, product.modules);
    }
    if (input.dryRun) {
      const { results, ready } = await this.review(tenant.db, tenant.schema, input.products);
      const { missing } = await this.categories(tenant.db, ready);
      return { results, newCategories: missing.map((path) => path.join(' › ')) };
    }

    try {
      return await tenant.conn.transaction().execute(async (trx) => {
        // Dos importaciones a la vez en la misma tienda van una detrás de otra.
        await sql`select pg_advisory_xact_lock(hashtext(${`${tenant.schema}:import`}))`.execute(trx);
        const db = trx.withSchema(tenant.schema);
        const { results, ready } = await this.review(db, tenant.schema, input.products);
        if (!ready.length) return { results, newCategories: [] };

        const { ids, missing } = await this.categories(db, ready);
        await this.createCategories(db, missing, ids);

        const free = await this.products.nextCodes(trx, tenant.schema, ready.filter((r) => !r.product.code).length);
        const coded = ready.map((r) => ({ ...r, code: r.product.code ?? (free.shift() as string) }));
        const rows = await db
          .insertInto('products')
          .values(
            coded.map(({ product, code, category }) => ({
              ...productValues({ ...product, categoryId: category.length ? (ids.get(pathKey(category)) ?? null) : null }),
              code,
              slug: productSlug(product.name, code),
            })),
          )
          .returning(['id', 'code'])
          .execute();
        const idByCode = new Map(rows.map((r) => [r.code, r.id]));
        const stock = await this.createVariants(db, coded, idByCode);
        for (const { product, code } of coded) {
          if (Object.keys(product.modules).length) await saveModuleData(db, idByCode.get(code) as string, product.modules);
        }
        await recordStock(db, stock, { reason: 'edit', actor, note: 'Stock inicial (importado)', origin: 'admin' });

        const codeByRow = new Map(coded.map((c) => [c.row, c.code]));
        return {
          results: results.map((r) =>
            r.status === 'ready' ? { ...r, status: 'created' as const, code: codeByRow.get(r.row) ?? null } : r,
          ),
          newCategories: missing.map((path) => path.join(' › ')),
        };
      });
    } catch (error) {
      // Alguien creó uno de estos productos justo en medio: al repetir, se salta.
      if (isUniqueViolation(error)) {
        throw new ConflictException('Alguien guardó uno de estos productos a la vez. Vuelve a pulsar Importar: lo que ya está no se repite.');
      }
      throw error;
    }
  }

  /** Qué se puede crear, qué ya existe y qué choca con otro código. */
  private async review(db: Db, schema: string, items: ImportProductInput[]): Promise<Review> {
    const codes = items.flatMap((i) => (i.product.code ? [i.product.code] : []));
    const names = items.map((i) => plain(i.product.name));
    // search_text (migración tenant 0003) hace en la base lo mismo que `plain`.
    const dbName = sql<string>`${sql.id(schema, 'search_text')}(${sql.ref('name')})`;
    const existing = await db
      .selectFrom('products')
      .select(['name', 'code', 'status'])
      .where((eb) =>
        eb.or([
          ...(codes.length ? [eb('code', 'in', codes)] : []),
          eb(dbName, 'in', names),
        ]),
      )
      .execute();
    const byCode = new Map(existing.map((e) => [e.code, e]));
    const byName = new Map(existing.filter((e) => e.status !== 'archived').map((e) => [plain(e.name), e]));

    const wantedVariants = items.flatMap(({ product: p }) => (p.code ? p.variants.map((v) => variantCode(p.code as string, v.optionValues)) : []));
    const takenVariants = new Set(
      wantedVariants.length
        ? (await db.selectFrom('productVariants').select('code').where('code', 'in', wantedVariants).execute()).map((v) => v.code)
        : [],
    );

    const ready: ImportProductInput[] = [];
    const seen = new Set<string>();
    const results = items.map((item): ImportResultDto => {
      const { product: p, row } = item;
      const base = { row, name: p.name, code: p.code ?? null, productStatus: null };
      // Con código manda el código; sin él, el nombre es lo único que lo identifica.
      const match = p.code ? byCode.get(p.code) : byName.get(plain(p.name));
      if (match) {
        return {
          ...base,
          status: 'exists',
          code: match.code,
          productStatus: match.status,
          message:
            plain(match.name) === plain(p.name)
              ? `Ya está en tu tienda (${match.code}${match.status === 'archived' ? ', archivado' : ''})`
              : `El código ${match.code} ya lo usa «${match.name}»`,
        };
      }
      const own = p.code ? [p.code, ...p.variants.map((v) => `v:${variantCode(p.code as string, v.optionValues)}`)] : [`n:${plain(p.name)}`];
      const clash = own.some((key) => seen.has(key) || (key.startsWith('v:') && takenVariants.has(key.slice(2))));
      if (clash || new Set(own).size !== own.length) {
        const message = seen.has(own[0])
          ? 'Está repetido en el archivo'
          : 'Dos variantes producen el mismo código; cambia el código o alguno de sus valores';
        return { ...base, status: 'error', message };
      }
      own.forEach((key) => seen.add(key));
      ready.push(item);
      return { ...base, status: 'ready', message: null };
    });
    return { results, ready };
  }

  /**
   * Busca las categorías por su nombre. Un nombre suelto vale para una categoría o,
   * si solo hay una con ese nombre, para una subcategoría. Las que faltan se devuelven
   * en `missing`, el padre siempre antes que la hija.
   */
  private async categories(db: Db, items: ImportProductInput[]): Promise<{ ids: Map<string, string>; missing: string[][] }> {
    const paths = new Map(items.filter((i) => i.category.length).map((i) => [pathKey(i.category), i.category]));
    const ids = new Map<string, string>();
    const missing = new Map<string, string[]>();
    if (!paths.size) return { ids, missing: [] };
    const all: Category[] = await db.selectFrom('categories').select(['id', 'name', 'parentId']).orderBy('position').execute();
    const find = (name: string, parentId: string | null) => all.find((c) => c.parentId === parentId && plain(c.name) === plain(name));

    // Primero las rutas completas: así «Anime» suelta ve si la hoja crea «Poleras › Anime».
    for (const [key, path] of [...paths].sort((a, b) => b[1].length - a[1].length)) {
      const top = find(path[0], null);
      if (path.length === 2) {
        const child = top && find(path[1], top.id);
        if (top) ids.set(pathKey([path[0]]), top.id);
        else missing.set(pathKey([path[0]]), [path[0]]);
        if (child) ids.set(key, child.id);
        else missing.set(key, path);
        continue;
      }
      const children = all.filter((c) => c.parentId && plain(c.name) === plain(path[0]));
      const match = top ?? (children.length === 1 ? children[0] : undefined);
      if (match) ids.set(key, match.id);
      else missing.set(key, path);
    }
    return { ids, missing: [...missing.values()].sort((a, b) => a.length - b.length) };
  }

  private async createCategories(db: Db, missing: string[][], ids: Map<string, string>): Promise<void> {
    if (!missing.length) return;
    const all = await db.selectFrom('categories').select(['slug', 'parentId', 'position']).execute();
    const slugs = new Set(all.map((c) => c.slug));
    const next = new Map<string | null, number>();
    for (const c of all) next.set(c.parentId, Math.max(next.get(c.parentId) ?? 0, c.position + 1));
    for (const path of missing) {
      const name = path[path.length - 1];
      const parentId = path.length === 2 ? (ids.get(pathKey([path[0]])) as string) : null;
      const base = slugify(name, 70) || 'categoria';
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
      slugs.add(slug);
      const position = next.get(parentId) ?? 0;
      next.set(parentId, position + 1);
      const { id } = await db.insertInto('categories').values({ name, slug, parentId, position }).returning('id').executeTakeFirstOrThrow();
      ids.set(pathKey(path), id);
    }
  }

  /** Crea las variantes de todos y devuelve el stock con que empieza cada cosa. */
  private async createVariants(
    db: Db,
    items: (ImportProductInput & { code: string })[],
    idByCode: Map<string, string>,
  ): Promise<StockChange[]> {
    const stock: StockChange[] = [];
    const variants = [];
    for (const { product: p, code } of items) {
      const productId = idByCode.get(code) as string;
      if (!p.variants.length && !p.madeToOrder) {
        stock.push({ productId, variantId: null, variantLabel: null, delta: p.stock, stockAfter: p.stock });
      }
      for (const [position, v] of p.variants.entries()) {
        variants.push({
          productId,
          code: variantCode(code, v.optionValues),
          optionValues: v.optionValues,
          price: v.price,
          stock: p.madeToOrder ? 0 : v.stock,
          position,
        });
      }
    }
    if (variants.length) {
      const rows = await db.insertInto('productVariants').values(variants).returning(['id', 'productId', 'optionValues', 'stock']).execute();
      for (const r of rows) {
        stock.push({ productId: r.productId, variantId: r.id, variantLabel: r.optionValues.join(' / '), delta: r.stock, stockAfter: r.stock });
      }
    }
    return stock;
  }
}
