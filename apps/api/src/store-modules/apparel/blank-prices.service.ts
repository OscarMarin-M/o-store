import { Injectable } from '@nestjs/common';
import {
  blankHasPocket,
  blankPriceKey,
  compareSizes,
  type BlankPriceDto,
  type BlankPriceMatchDto,
  type BlankPriceMatchInput,
  type BlankPriceRowInput,
} from '@o-stores/contracts';
import type { QueryCreator } from 'kysely';
import { TenantDbService } from '../../catalog/tenant-db.service';
import { requireModule } from '../module-data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

interface PriceRow {
  garment: string;
  pocket: boolean;
  size: string;
  unitPrice: string | number | null;
  dozenPrice: string | number | null;
}

const PRICE_COLUMNS = ['garment', 'pocket', 'size', 'unitPrice', 'dozenPrice'] as const;

/** Nombre de la opción de talla en las variantes. */
const isSizeOption = (name: string) => /^tall(a|e)s?$|^size$/i.test(name.trim());

const price = (v: string | number | null) => (v === null ? null : Number(v));

/**
 * Precios de prendas lisas (módulo apparel): por prenda, bolsillo y talla, por unidad y
 * por docena. Compras por lote los pide en su formulario y los recuerda aquí.
 */
@Injectable()
export class BlankPricesService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string): Promise<BlankPriceDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    const db = tenant.db as unknown as AnyDb;
    const rows = (await db.selectFrom('apparel_blank_prices').select([...PRICE_COLUMNS]).execute()) as PriceRow[];
    return rows
      .map((r) => this.toDto(r))
      .sort((a, b) => a.garment.localeCompare(b.garment) || Number(a.pocket) - Number(b.pocket) || compareSizes(a.size, b.size));
  }

  /**
   * Guarda o actualiza los precios recibidos (una fila sin ningún precio se borra); el
   * resto de la tabla no cambia. Todo en una transacción.
   */
  async upsert(storeId: string, rows: BlankPriceRowInput[]): Promise<BlankPriceDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema) as unknown as AnyDb;
      for (const r of rows) {
        const key = { garment: r.garment, pocket: blankHasPocket(r.garment, r.pocket), size: r.size.trim().toUpperCase() };
        if (r.unitPrice === null && r.dozenPrice === null) {
          await db
            .deleteFrom('apparel_blank_prices')
            .where('garment', '=', key.garment)
            .where('pocket', '=', key.pocket)
            .where('size', '=', key.size)
            .execute();
          continue;
        }
        const values = { unitPrice: r.unitPrice, dozenPrice: r.dozenPrice, updatedAt: new Date() };
        await db
          .insertInto('apparel_blank_prices')
          .values({ ...key, ...values })
          .onConflict((oc) => oc.columns(['garment', 'pocket', 'size']).doUpdateSet(values))
          .execute();
      }
    });
    return this.list(storeId);
  }

  /** Prenda, bolsillo, talla, color y precios guardados de cada producto o variante. */
  async match(storeId: string, input: BlankPriceMatchInput): Promise<BlankPriceMatchDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    const db = tenant.db as unknown as AnyDb;
    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const variantIds = input.items.map((i) => i.variantId).filter((v): v is string => !!v);
    const [products, variants, prices] = await Promise.all([
      db
        .selectFrom('products as p')
        .leftJoin('apparel_products as a', 'a.productId', 'p.id')
        .select(['p.id', 'p.optionNames', 'a.garment', 'a.pocket'])
        .where('p.id', 'in', productIds)
        .execute() as Promise<{ id: string; optionNames: string[]; garment: string | null; pocket: boolean | null }[]>,
      variantIds.length
        ? (db.selectFrom('product_variants').select(['id', 'optionValues']).where('id', 'in', variantIds).execute() as Promise<{ id: string; optionValues: string[] }[]>)
        : Promise.resolve([]),
      db.selectFrom('apparel_blank_prices').select([...PRICE_COLUMNS]).execute() as Promise<PriceRow[]>,
    ]);
    const byProduct = new Map(products.map((p) => [p.id, p]));
    const byVariant = new Map(variants.map((v) => [v.id, v]));
    const table = new Map(prices.map((r) => [blankPriceKey(r.garment, r.pocket, r.size), this.toDto(r)]));
    return input.items.map((item) => {
      const product = byProduct.get(item.productId);
      const garment = product?.garment ?? null;
      const pocket = blankHasPocket(garment, product?.pocket);
      const sizeIndex = product ? product.optionNames.findIndex(isSizeOption) : -1;
      const values = item.variantId ? (byVariant.get(item.variantId)?.optionValues ?? []) : [];
      const size = sizeIndex >= 0 ? (values[sizeIndex] ?? null) : null;
      const rest = values.filter((_, i) => i !== sizeIndex);
      const saved = garment && size ? table.get(blankPriceKey(garment, pocket, size)) : undefined;
      return {
        productId: item.productId,
        variantId: item.variantId,
        garment,
        pocket,
        size,
        label: rest.length ? rest.join(' / ') : null,
        unitPrice: saved?.unitPrice ?? null,
        dozenPrice: saved?.dozenPrice ?? null,
      };
    });
  }

  private toDto(r: PriceRow): BlankPriceDto {
    return { garment: r.garment, pocket: r.pocket, size: r.size, unitPrice: price(r.unitPrice), dozenPrice: price(r.dozenPrice) };
  }
}
