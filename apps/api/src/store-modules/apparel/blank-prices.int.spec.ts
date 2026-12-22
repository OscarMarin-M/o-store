import { blankPricesInputSchema, blankUnitCost, productInputSchema, type ProductDto } from '@o-stores/contracts';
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

describe('blankUnitCost', () => {
  it('divide el precio del paquete y redondea al centavo', () => {
    expect(blankUnitCost(210, 12)).toBe(17.5);
    expect(blankUnitCost(220, 12)).toBe(18.33);
    expect(blankUnitCost(35, 1)).toBe(35);
  });
});

describe('blankPricesInputSchema', () => {
  it('no deja dos precios para la misma prenda, bolsillo y talla', () => {
    const r = blankPricesInputSchema.safeParse({
      rows: [
        { garment: 'hoodie', pocket: true, size: 'm', packPrice: 210, packSize: 12 },
        { garment: 'hoodie', pocket: true, size: 'M ', packPrice: 215, packSize: 12 },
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

  it('guarda la tabla, la ordena por talla y calcula el costo por unidad', async () => {
    const saved = await prices.replace(
      storeId,
      blankPricesInputSchema.parse({
        rows: [
          { garment: 'hoodie', pocket: true, size: 'L', packPrice: 220, packSize: 12 },
          { garment: 'hoodie', pocket: true, size: 'm', packPrice: 210, packSize: 12 },
          { garment: 'tshirt', pocket: true, size: 'M', packPrice: 25, packSize: 1 },
        ],
      }).rows,
    );
    expect(saved.map((r) => [r.garment, r.pocket, r.size, r.unitCost])).toEqual([
      ['hoodie', true, 'M', 17.5],
      ['hoodie', true, 'L', 18.33],
      ['tshirt', false, 'M', 25],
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
    expect(found.map((f) => [f.garment, f.pocket, f.size, f.unitCost])).toEqual([
      ['hoodie', true, 'M', 17.5],
      ['hoodie', true, 'L', 18.33],
      // Sin fila para XXL: no se propone nada.
      ['hoodie', true, 'XXL', null],
      ['tshirt', false, 'M', 25],
    ]);
  });

  it('guardar reemplaza la tabla anterior', async () => {
    const saved = await prices.replace(storeId, []);
    expect(saved).toEqual([]);
  });
});
