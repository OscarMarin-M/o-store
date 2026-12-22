import { blankLotCost, blankPricesInputSchema, compareSizes, productInputSchema, type ProductDto } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProductsService } from '../../catalog/products.service';
import type { TenantDbService } from '../../catalog/tenant-db.service';
import type { AppConfig } from '../../config/app-config';
import type { SupabaseAdmin } from '../../database/database.module';
import { createTestStore, type TestStore } from '../../testing/pglite';
import { BlankPricesService } from './blank-prices.service';

/* Precios de prendas lisas por prenda, bolsillo y talla, contra Postgres en memoria. */

const config = { publicAssetUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) } as AppConfig;
const storeId = 'store-test';

describe('blankLotCost (docenas + sueltas)', () => {
  it('cobra cada docena completa a precio docena y lo que sobra a precio unidad', () => {
    // 15 sudaderas M: 12 a Bs 210 la docena y 3 a Bs 20 = Bs 270.
    expect(blankLotCost(15, 20, 210)).toEqual({ dozens: 1, loose: 3, cents: 27_000 });
    expect(blankLotCost(24, 20, 210)).toEqual({ dozens: 2, loose: 0, cents: 42_000 });
    expect(blankLotCost(11, 20, 210)).toEqual({ dozens: 0, loose: 11, cents: 22_000 });
  });

  it('sin precio docena todo va por unidad; sin precio unidad, la suelta es la doceava parte', () => {
    expect(blankLotCost(15, 20, null)).toEqual({ dozens: 0, loose: 15, cents: 30_000 });
    // 220 / 12 = 18,333… por suelta: 12 + 1 = 220 + 18,33.
    expect(blankLotCost(13, null, 220)).toEqual({ dozens: 1, loose: 1, cents: 23_833 });
    expect(blankLotCost(5, null, null)).toBeNull();
    expect(blankLotCost(0, 20, 210)).toEqual({ dozens: 0, loose: 0, cents: 0 });
  });
});

describe('compareSizes', () => {
  it('ordena las tallas como en la etiqueta y deja al final las desconocidas', () => {
    expect(['XL', 'Única', 'S', 'XXL', 'M', 'L'].sort(compareSizes)).toEqual(['S', 'M', 'L', 'XL', 'XXL', 'Única']);
  });
});

describe('blankPricesInputSchema', () => {
  it('no deja dos precios para la misma prenda, bolsillo y talla', () => {
    const r = blankPricesInputSchema.safeParse({
      rows: [
        { garment: 'hoodie', pocket: true, size: 'm', dozenPrice: 210 },
        { garment: 'hoodie', pocket: true, size: 'M ', dozenPrice: 215 },
      ],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['rows', 1, 'size']);
  });
});

describe('precios de prendas lisas (Postgres en memoria)', () => {
  let store: TestStore;
  let prices: BlankPricesService;
  let capucha: ProductDto;
  let polera: ProductDto;

  beforeAll(async () => {
    store = await createTestStore(['apparel']);
    const tenants = store.tenants as unknown as TenantDbService;
    const products = new ProductsService(tenants, config, {} as SupabaseAdmin);
    prices = new BlankPricesService(tenants);
    capucha = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Sudadera Illimani',
        price: 300,
        optionNames: ['Color', 'Talla'],
        variants: [
          { optionValues: ['Negro', 'M'], stock: 0 },
          { optionValues: ['Negro', 'L'], stock: 0 },
          { optionValues: ['Negro', 'XXL'], stock: 0 },
        ],
        modules: { apparel: { garment: 'hoodie', pocket: true } },
      }),
    );
    polera = await products.create(
      storeId,
      productInputSchema.parse({
        name: 'Polera Lisa',
        price: 90,
        optionNames: ['Talla'],
        variants: [{ optionValues: ['M'], stock: 0 }],
        // Bolsillo marcado en una polera: no cuenta.
        modules: { apparel: { garment: 'tshirt', pocket: true } },
      }),
    );
  });

  afterAll(() => store?.close());

  it('guarda los precios, los ordena por talla y el bolsillo solo cuenta en sudaderas', async () => {
    const saved = await prices.upsert(
      storeId,
      blankPricesInputSchema.parse({
        rows: [
          { garment: 'hoodie', pocket: true, size: 'L', unitPrice: 21, dozenPrice: 220 },
          { garment: 'hoodie', pocket: true, size: 'm', unitPrice: 20, dozenPrice: 210 },
          { garment: 'tshirt', pocket: true, size: 'M', unitPrice: 25 },
        ],
      }).rows,
    );
    expect(saved.map((r) => [r.garment, r.pocket, r.size, r.unitPrice, r.dozenPrice])).toEqual([
      ['hoodie', true, 'M', 20, 210],
      ['hoodie', true, 'L', 21, 220],
      ['tshirt', false, 'M', 25, null],
    ]);
  });

  it('propone el costo de cada variante según su prenda, bolsillo y talla', async () => {
    const [m, l, xxl] = capucha.variants;
    const found = await prices.match(storeId, {
      items: [
        { productId: capucha.id, variantId: m.id },
        { productId: capucha.id, variantId: l.id },
        { productId: capucha.id, variantId: xxl.id },
        { productId: polera.id, variantId: polera.variants[0].id },
      ],
    });
    expect(found.map((f) => [f.garment, f.pocket, f.size, f.label, f.unitPrice, f.dozenPrice])).toEqual([
      ['hoodie', true, 'M', 'Negro', 20, 210],
      ['hoodie', true, 'L', 'Negro', 21, 220],
      // Sin fila para XXL: sin precios.
      ['hoodie', true, 'XXL', 'Negro', null, null],
      ['tshirt', false, 'M', null, 25, null],
    ]);
  });

  it('actualizar cambia solo lo enviado y una fila sin precios se borra', async () => {
    const saved = await prices.upsert(storeId, [
      { garment: 'hoodie', pocket: true, size: 'M', unitPrice: 19, dozenPrice: 205 },
      { garment: 'tshirt', pocket: false, size: 'M', unitPrice: null, dozenPrice: null },
    ]);
    expect(saved.map((r) => [r.garment, r.size, r.unitPrice, r.dozenPrice])).toEqual([
      ['hoodie', 'M', 19, 205],
      ['hoodie', 'L', 21, 220],
    ]);
  });
});
