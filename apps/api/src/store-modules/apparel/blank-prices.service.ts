import { Injectable } from '@nestjs/common';
import {
  blankHasPocket,
  blankPriceKey,
  blankUnitCost,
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
  packPrice: string | number;
  packSize: number;
}

/** Orden habitual de tallas; las que no están van al final, por nombre. */
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL'];
const sizeRank = (s: string) => {
  const i = SIZE_ORDER.indexOf(s.toUpperCase());
  return i === -1 ? SIZE_ORDER.length : i;
};

/** Nombre de la opción de talla en las variantes. */
const isSizeOption = (name: string) => /^tall(a|e)s?$|^size$/i.test(name.trim());

/**
 * Precios de prendas lisas (módulo apparel): por prenda, bolsillo y talla.
 * Compras por lote los usa para proponer el costo de compra de cada línea.
 */
@Injectable()
export class BlankPricesService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string): Promise<BlankPriceDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    const db = tenant.db as unknown as AnyDb;
    const rows = (await db.selectFrom('apparel_blank_prices').select(['garment', 'pocket', 'size', 'packPrice', 'packSize']).execute()) as PriceRow[];
    return rows
      .map((r) => this.toDto(r))
      .sort((a, b) => a.garment.localeCompare(b.garment) || Number(a.pocket) - Number(b.pocket) || sizeRank(a.size) - sizeRank(b.size) || a.size.localeCompare(b.size));
  }

  /** Guarda la tabla completa (reemplaza la anterior) en una sola transacción. */
  async replace(storeId: string, rows: BlankPriceRowInput[]): Promise<BlankPriceDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema) as unknown as AnyDb;
      await db.deleteFrom('apparel_blank_prices').execute();
      if (rows.length) {
        await db
          .insertInto('apparel_blank_prices')
          .values(
            rows.map((r) => ({
              garment: r.garment,
              pocket: blankHasPocket(r.garment, r.pocket),
              size: r.size.trim().toUpperCase(),
              packPrice: r.packPrice,
              packSize: r.packSize,
              updatedAt: new Date(),
            })),
          )
          .execute();
      }
    });
    return this.list(storeId);
  }

  /** Prenda, bolsillo, talla y costo por unidad de cada producto o variante. */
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
      db.selectFrom('apparel_blank_prices').select(['garment', 'pocket', 'size', 'packPrice', 'packSize']).execute() as Promise<PriceRow[]>,
    ]);
    const byProduct = new Map(products.map((p) => [p.id, p]));
    const byVariant = new Map(variants.map((v) => [v.id, v]));
    const table = new Map(prices.map((r) => [blankPriceKey(r.garment, r.pocket, r.size), this.toDto(r).unitCost]));
    return input.items.map((item) => {
      const product = byProduct.get(item.productId);
      const garment = product?.garment ?? null;
      const pocket = blankHasPocket(garment, product?.pocket);
      const sizeIndex = product ? product.optionNames.findIndex(isSizeOption) : -1;
      const variant = item.variantId ? byVariant.get(item.variantId) : undefined;
      const size = sizeIndex >= 0 ? (variant?.optionValues[sizeIndex] ?? null) : null;
      const unitCost = garment && size ? (table.get(blankPriceKey(garment, pocket, size)) ?? null) : null;
      return { productId: item.productId, variantId: item.variantId, garment, pocket, size, unitCost };
    });
  }

  private toDto(r: PriceRow): BlankPriceDto {
    const packPrice = Number(r.packPrice);
    return { garment: r.garment, pocket: r.pocket, size: r.size, packPrice, packSize: r.packSize, unitCost: blankUnitCost(packPrice, r.packSize) };
  }
}
