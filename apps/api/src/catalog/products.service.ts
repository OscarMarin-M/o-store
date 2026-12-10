import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { fieldError } from '@o-stores/contracts';
import type {
  ModuleFilterValues,
  ProductDto,
  ProductModules,
  ProductImageUploadDto,
  ProductInput,
  ProductListDto,
  ProductListQuery,
  ProductStatus,
  StoreSettingsDto,
  UpdateStoreSettingsInput,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type Selectable, type Transaction } from 'kysely';
import { randomUUID } from 'node:crypto';
import { paginate } from '../common/paginate';
import { isForeignKeyViolation, isUniqueViolation } from '../common/pg-errors';
import { AppConfig, STORE_ASSETS_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';
import type { ProductVariantsTable, ProductsTable, TenantDB } from '../database/types';
import type { AuthUser } from '../auth/auth.types';
import { recordStock, type StockChange } from '../inventory/stock-ledger';
import { cleanImageValues, productCode, productSlug, variantCode } from '@o-stores/contracts';
import {
  checkModules,
  loadModuleData,
  moduleFieldOfConstraint,
  moduleFilterConditions,
  saveModuleData,
} from '../store-modules/module-data';
import { TenantDbService, type Tenant } from './tenant-db.service';

type TenantQuery = QueryCreator<TenantDB>;

type ProductRow = Selectable<ProductsTable>;
type VariantRow = Selectable<ProductVariantsTable>;

@Injectable()
export class ProductsService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly config: AppConfig,
    @Inject(SUPABASE_ADMIN) private readonly supabase: SupabaseAdmin,
  ) {}

  // ---- Ajustes ----

  async getSettings(storeId: string): Promise<StoreSettingsDto> {
    const { db } = await this.tenants.forStore(storeId);
    const row = await db
      .selectFrom('settings')
      .select(['currency', 'productCodePrefix', 'unpaidOrderHours'])
      .executeTakeFirstOrThrow();
    return row;
  }

  async updateSettings(storeId: string, input: UpdateStoreSettingsInput): Promise<StoreSettingsDto> {
    const { db } = await this.tenants.forStore(storeId);
    if (Object.keys(input).length) {
      await db
        .updateTable('settings')
        .set({ ...input, updatedAt: new Date() })
        .execute();
    }
    return this.getSettings(storeId);
  }

  // ---- Productos ----

  async list(
    storeId: string,
    query: ProductListQuery,
    filters: ModuleFilterValues = {},
  ): Promise<ProductListDto> {
    const { db, schema, modules } = await this.tenants.forStore(storeId);
    let base = db.selectFrom('products as p');
    if (query.status) {
      base = base.where('p.status', '=', query.status);
    } else {
      // Sin filtro, lo archivado no aparece: para eso está el filtro "Archivados".
      base = base.where('p.status', '!=', 'archived');
    }
    if (query.q) {
      // search_text (migración tenant 0003) quita tildes y mayúsculas: "polera nandu"
      // encuentra "Polera Ñandú". La expresión es la misma del índice de trigramas,
      // así Postgres lo usa en vez de recorrer toda la tabla.
      const searchText = sql.id(schema, 'search_text');
      const term = `%${query.q.replace(/[%_\\]/g, '\\$&')}%`;
      base = base.where(
        sql<boolean>`${searchText}(${sql.ref('p.name')} || ' ' || ${sql.ref('p.code')}) like ${searchText}(${term})`,
      );
    }
    if (query.categoryId === 'none') {
      base = base.where('p.categoryId', 'is', null);
    } else if (query.categoryId) {
      const id = query.categoryId;
      // La categoría y sus subcategorías.
      base = base.where((eb) =>
        eb.or([
          eb('p.categoryId', '=', id),
          eb('p.categoryId', 'in', eb.selectFrom('categories').select('id').where('parentId', '=', id)),
        ]),
      );
    }
    for (const condition of moduleFilterConditions(schema, modules, filters, 'p.id')) {
      base = base.where(condition);
    }

    return paginate(
      base,
      (qb) =>
        qb
          .select([
            'p.id',
            'p.code',
            'p.name',
            'p.status',
            'p.price',
            'p.compareAtPrice',
            'p.priceCurrency',
            'p.images',
            'p.categoryId',
            'p.madeToOrder',
            'p.updatedAt',
          ])
          .select((eb) => [
            eb
              .selectFrom('productVariants as v')
              .whereRef('v.productId', '=', 'p.id')
              .select(eb.fn.countAll<string>().as('n'))
              .as('variantCount'),
            // Con variantes, el stock es la suma de las variantes.
            sql<number>`coalesce(
              (select sum(v.stock) from ${sql.table(`${schema}.product_variants`)} v where v.product_id = p.id),
              p.stock
            )::int`.as('totalStock'),
          ])
          .$call((q) => {
            switch (query.sort) {
              case 'name':
                return q.orderBy(sql`lower(${sql.ref('p.name')})`, query.dir);
              case 'code':
                return q.orderBy('p.code', query.dir);
              case 'stock':
                return q.orderBy('totalStock', query.dir);
              default:
                return q.orderBy('p.updatedAt', query.dir);
            }
          })
          // Desempate estable entre páginas (ver paginate).
          .orderBy('p.id'),
      query,
      (r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        status: r.status,
        price: Number(r.price),
        compareAtPrice: r.compareAtPrice === null ? null : Number(r.compareAtPrice),
        priceCurrency: r.priceCurrency,
        totalStock: Number(r.totalStock),
        madeToOrder: r.madeToOrder,
        variantCount: Number(r.variantCount ?? 0),
        categoryId: r.categoryId,
        coverUrl: this.config.publicAssetUrl(r.images[0] ?? null),
        updatedAt: r.updatedAt.toISOString(),
      }),
    );
  }

  async get(storeId: string, productId: string): Promise<ProductDto> {
    const tenant = await this.tenants.forStore(storeId);
    return this.load(tenant, productId);
  }

  async create(storeId: string, input: ProductInput, actor: AuthUser | null = null): Promise<ProductDto> {
    const tenant = await this.tenants.forStore(storeId);
    this.checkImages(storeId, input.images);
    checkModules(tenant.modules, input.modules);
    const id = await this.write(tenant, input, async (trx) => {
      const code = input.code ?? (await this.nextCode(trx, tenant.schema));
      const row = await trx
        .withSchema(tenant.schema)
        .insertInto('products')
        .values({
          ...this.productValues(input),
          code,
          slug: productSlug(input.name, code),
        })
        .returning(['id', 'code'])
        .executeTakeFirstOrThrow();
      await this.syncVariants(trx, tenant.schema, row.id, row.code, input);
      await saveModuleData(trx.withSchema(tenant.schema), row.id, input.modules);
      await this.recordEdit(trx.withSchema(tenant.schema), row.id, new Map(), actor, 'Stock inicial');
      return row.id;
    });
    return this.load(tenant, id);
  }

  async update(storeId: string, productId: string, input: ProductInput, actor: AuthUser | null = null): Promise<ProductDto> {
    const tenant = await this.tenants.forStore(storeId);
    this.checkImages(storeId, input.images);
    checkModules(tenant.modules, input.modules);
    await this.write(tenant, input, async (trx) => {
      const current = await trx
        .withSchema(tenant.schema)
        .selectFrom('products')
        .select(['id', 'code'])
        .where('id', '=', productId)
        .executeTakeFirst();
      if (!current) throw new NotFoundException('Producto no encontrado');
      const before = await this.stockSnapshot(trx.withSchema(tenant.schema), productId);
      input = keepConcurrentStock(input, before);
      const code = input.code ?? current.code;
      // La dirección sigue al nombre; los enlaces viejos llevan el código al final
      // y la tienda los redirige (StorefrontService.product busca por código).
      await trx
        .withSchema(tenant.schema)
        .updateTable('products')
        .set({ ...this.productValues(input), code, slug: productSlug(input.name, code), updatedAt: new Date() })
        .where('id', '=', productId)
        .execute();
      await this.syncVariants(trx, tenant.schema, productId, code, input);
      await saveModuleData(trx.withSchema(tenant.schema), productId, input.modules);
      await this.recordEdit(trx.withSchema(tenant.schema), productId, before, actor);
      return productId;
    });
    return this.load(tenant, productId);
  }

  /**
   * Pone a cada producto la dirección de su nombre y código actuales (los
   * guardados antes de que la dirección siguiera al nombre). Devuelve cuántos cambió.
   */
  async refreshSlugs(storeId: string): Promise<number> {
    const tenant = await this.tenants.forStore(storeId);
    const rows = await tenant.db.selectFrom('products').select(['id', 'name', 'code', 'slug']).execute();
    const stale = rows.filter((r) => r.slug !== productSlug(r.name, r.code));
    await tenant.conn.transaction().execute(async (trx) => {
      for (const r of stale) {
        await trx
          .withSchema(tenant.schema)
          .updateTable('products')
          .set({ slug: productSlug(r.name, r.code) })
          .where('id', '=', r.id)
          .execute();
      }
    });
    return stale.length;
  }

  /** Archivar en vez de borrar: los pedidos antiguos siguen sabiendo qué se vendió. */
  async setStatus(storeId: string, productId: string, status: ProductStatus): Promise<ProductDto> {
    const tenant = await this.tenants.forStore(storeId);
    const result = await tenant.db
      .updateTable('products')
      .set({ status, updatedAt: new Date() })
      .where('id', '=', productId)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw new NotFoundException('Producto no encontrado');
    return this.load(tenant, productId);
  }

  /** URL firmada para subir una foto de producto directo a Storage. */
  async createImageUpload(storeId: string, extension: string): Promise<ProductImageUploadDto> {
    await this.tenants.forStore(storeId);
    const path = `${storeId}/products/${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage
      .from(STORE_ASSETS_BUCKET)
      .createSignedUploadUrl(path);
    if (error || !data) {
      throw new InternalServerErrorException('No se pudo preparar la subida de la foto');
    }
    return { path: data.path, signedUrl: data.signedUrl };
  }

  // ---- Interno ----

  /**
   * Stock del producto y de cada variante, bloqueado hasta el final de la
   * transacción. Clave: '' para el producto, valores de la variante para ellas.
   */
  private async stockSnapshot(db: TenantQuery, productId: string): Promise<Map<string, StockChange>> {
    const product = await db.selectFrom('products').select('stock').where('id', '=', productId).forUpdate().executeTakeFirst();
    const variants = await db
      .selectFrom('productVariants')
      .select(['id', 'optionValues', 'stock'])
      .where('productId', '=', productId)
      .forUpdate()
      .execute();
    const map = new Map<string, StockChange>();
    if (product) map.set('', { productId, variantId: null, variantLabel: null, delta: 0, stockAfter: product.stock });
    for (const v of variants) {
      map.set(v.optionValues.join('\u0000'), { productId, variantId: v.id, variantLabel: v.optionValues.join(' / '), delta: 0, stockAfter: v.stock });
    }
    return map;
  }

  /** Anota en el historial lo que cambió el stock al guardar la ficha. */
  private async recordEdit(db: TenantQuery, productId: string, before: Map<string, StockChange>, actor: AuthUser | null, note: string | null = null): Promise<void> {
    const after = await this.stockSnapshot(db, productId);
    const changes = [...after.entries()].map(([key, now]) => ({ ...now, delta: now.stockAfter - (before.get(key)?.stockAfter ?? 0) }));
    await recordStock(db, changes, { reason: 'edit', actor, note, origin: 'admin' });
  }

  private productValues(input: ProductInput) {
    return {
      name: input.name,
      description: input.description,
      price: input.price,
      compareAtPrice: input.compareAtPrice,
      priceCurrency: input.priceCurrency,
      // Con variantes, el stock vive en cada variante; bajo pedido no hay stock.
      stock: input.optionNames.length || input.madeToOrder ? 0 : input.stock,
      madeToOrder: input.madeToOrder,
      status: input.status,
      categoryId: input.categoryId,
      images: input.images,
      imageValues: JSON.stringify(cleanImageValues(input.imageValues, input.images, input.optionNames, input.variants)),
      optionNames: input.optionNames,
    };
  }

  private async nextCode(trx: Transaction<TenantDB>, schema: string): Promise<string> {
    const { productCodePrefix } = await trx
      .withSchema(schema)
      .selectFrom('settings')
      .select('productCodePrefix')
      .executeTakeFirstOrThrow();
    // Si alguien ya puso a mano un código como TCG-0005, el contador lo salta.
    for (let attempt = 0; attempt < 20; attempt++) {
      const { rows } = await sql<{ n: string }>`select nextval(${`${schema}.product_code_seq`}::regclass) as n`.execute(trx);
      const code = productCode(productCodePrefix, rows[0].n);
      const taken = await trx
        .withSchema(schema)
        .selectFrom('products')
        .select('id')
        .where('code', '=', code)
        .executeTakeFirst();
      if (!taken) return code;
    }
    throw new ConflictException(fieldError('code', 'No se encontró un código libre; escribe uno a mano'));
  }

  /**
   * Deja las variantes como en `input`: actualiza las que ya existían (misma
   * combinación, mismo id), crea las nuevas y borra las que ya no están.
   */
  private async syncVariants(
    trx: Transaction<TenantDB>,
    schema: string,
    productId: string,
    code: string,
    input: ProductInput,
  ): Promise<void> {
    const db = trx.withSchema(schema);
    const existing = await db
      .selectFrom('productVariants')
      .select(['id', 'optionValues'])
      .where('productId', '=', productId)
      .execute();
    const wanted = new Set(input.variants.map((v) => v.optionValues.join('\u0000')));
    const stale = existing
      .filter((v) => !wanted.has(v.optionValues.join('\u0000')))
      .map((v) => v.id);
    if (stale.length) {
      await db.deleteFrom('productVariants').where('id', 'in', stale).execute();
    }

    for (const [position, v] of input.variants.entries()) {
      await db
        .insertInto('productVariants')
        .values({
          productId,
          code: variantCode(code, v.optionValues),
          optionValues: v.optionValues,
          price: v.price,
          stock: input.madeToOrder ? 0 : v.stock,
          position,
        })
        .onConflict((oc) =>
          oc.columns(['productId', 'optionValues']).doUpdateSet((eb) => ({
            code: eb.ref('excluded.code'),
            price: eb.ref('excluded.price'),
            stock: eb.ref('excluded.stock'),
            position: eb.ref('excluded.position'),
            updatedAt: new Date(),
          })),
        )
        .execute();
    }
  }

  /** Ejecuta una escritura en transacción y traduce los choques de código únicos. */
  private async write(
    tenant: Tenant,
    input: ProductInput,
    work: (trx: Transaction<TenantDB>) => Promise<string>,
  ): Promise<string> {
    try {
      return await tenant.conn.transaction().execute(work);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const constraint = (error as { constraint?: string }).constraint ?? '';
        throw new ConflictException(
          constraint.startsWith('product_variants')
            ? fieldError('variants', 'Dos variantes producen el mismo código; cambia alguno de sus valores')
            : fieldError('code', `El código ${input.code ?? ''} ya lo usa otro producto; elige otro`),
        );
      }
      if (isForeignKeyViolation(error)) {
        const constraint = (error as { constraint?: string }).constraint ?? '';
        const moduleField = moduleFieldOfConstraint(constraint);
        throw new BadRequestException(
          moduleField
            ? fieldError(moduleField, 'Lo elegido ya no existe; elige otra opción')
            : fieldError('categoryId', 'La categoría elegida ya no existe; elige otra'),
        );
      }
      throw error;
    }
  }

  private checkImages(storeId: string, images: string[]): void {
    const prefix = `${storeId}/products/`;
    if (images.some((path) => !path.startsWith(prefix))) {
      throw new BadRequestException(fieldError('images', 'Alguna foto no pertenece a esta tienda'));
    }
  }

  private async load({ db, modules }: Tenant, productId: string): Promise<ProductDto> {
    const row = await db
      .selectFrom('products')
      .selectAll()
      .where('id', '=', productId)
      .executeTakeFirst();
    if (!row) throw new NotFoundException('Producto no encontrado');
    const variants = await db
      .selectFrom('productVariants')
      .selectAll()
      .where('productId', '=', productId)
      .orderBy('position')
      .execute();
    return this.toDto(row, variants, await loadModuleData(db, modules, productId));
  }

  private toDto(row: ProductRow, variants: VariantRow[], modules: ProductModules): ProductDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      slug: row.slug,
      description: row.description,
      price: Number(row.price),
      compareAtPrice: row.compareAtPrice === null ? null : Number(row.compareAtPrice),
      priceCurrency: row.priceCurrency,
      stock: row.stock,
      madeToOrder: row.madeToOrder,
      status: row.status,
      categoryId: row.categoryId,
      images: row.images.map((path) => ({
        path,
        url: this.config.publicAssetUrl(path) ?? '',
      })),
      imageValues: row.imageValues as Record<string, string>,
      optionNames: row.optionNames,
      variants: variants.map((v) => ({
        id: v.id,
        code: v.code,
        optionValues: v.optionValues,
        price: v.price === null ? null : Number(v.price),
        stock: v.stock,
      })),
      modules,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/**
 * Stock final al guardar la ficha. El formulario manda el stock que mostraba al
 * abrirse (`stockBase`): si el usuario no lo tocó, se conserva el de la base,
 * que pudo cambiar por una venta mientras tanto; si lo tocó y la base también
 * cambió, 409 en vez de pisar la venta. Sin `stockBase` (otros clientes), manda
 * lo recibido, como antes.
 */
export function keepConcurrentStock(input: ProductInput, before: Map<string, StockChange>): ProductInput {
  if (input.madeToOrder) return input;
  const resolve = (wanted: number, base: number | undefined, current: number | undefined, field: string, what = ''): number => {
    if (base === undefined || current === undefined || current === base) return wanted;
    if (wanted === base) return current;
    throw new ConflictException(fieldError(field, `${what}El stock cambió mientras editabas (¿una venta?): ahora hay ${current}. Revisa el número y guarda de nuevo`));
  };
  return {
    ...input,
    stock: input.optionNames.length ? input.stock : resolve(input.stock, input.stockBase, before.get('')?.stockAfter, 'stock'),
    variants: input.variants.map((v, i) => ({
      ...v,
      stock: resolve(v.stock, v.stockBase, before.get(v.optionValues.join('\u0000'))?.stockAfter, `variants.${i}.stock`, `${v.optionValues.join(' / ')}: `),
    })),
  };
}
