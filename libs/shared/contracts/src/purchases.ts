import { z } from 'zod';
import { optionalText } from './customers';
import { listQuerySchema } from './lists';

/*
 * Compras (lotes): llega mercadería terminada y se anota cuánto costó cada unidad.
 * Cada línea es un producto o variante con su cantidad y su costo de compra por unidad
 * (p. ej. la prenda lisa). La «manufactura» (estampado, bordado, transporte…) se pone
 * por unidad o para todo el lote; lo del lote se reparte igual entre todas las unidades.
 * Al registrarla suma el stock; anularla lo resta si aún está.
 */

const cents = (bs: number) => Math.round(bs * 100);

const money = z
  .number({ error: 'Escribe un importe, por ejemplo 45 o 12,50' })
  .min(0, 'No puede ser negativo')
  .max(9_999_999.99)
  .multipleOf(0.01, 'Máximo dos decimales');

/** Conceptos que se proponen al añadir un costo (se puede escribir otro). */
export const PURCHASE_COST_SUGGESTIONS = ['Transporte', 'Etiquetas', 'Empaque'];
/** Los de una tienda de ropa, delante: se llevan las prendas lisas al taller (DTF). */
export const APPAREL_COST_SUGGESTIONS = ['Estampado DTF', 'Planchado', 'Bordado'];

export const purchaseItemInputSchema = z.strictObject({
  productId: z.uuid({ error: 'Elige un producto' }),
  variantId: z.uuid().nullable().default(null),
  quantity: z.number({ error: 'Escribe la cantidad' }).int('Debe ser un número entero').min(1, 'Al menos 1').max(100_000, 'Demasiado grande'),
  /** Costo de compra por unidad, en Bs (0 si todo va en manufactura). */
  baseCost: money.default(0),
});

export const purchaseCostInputSchema = z.strictObject({
  concept: z.string().trim().min(1, 'Escribe qué es. Ej.: Estampado').max(60, 'Máximo 60 caracteres'),
  amount: money.refine((n) => n > 0, 'Debe ser mayor que 0'),
  /** true: por cada unidad del lote; false: una vez para todo el lote. */
  perUnit: z.boolean(),
});

export const purchaseInputSchema = z
  .strictObject({
    /** Día de la compra, AAAA-MM-DD (hora de La Paz). */
    purchasedOn: z.iso.date({ error: 'Elige la fecha' }),
    supplier: optionalText(120),
    note: optionalText(500),
    items: z.array(purchaseItemInputSchema).min(1, 'Añade al menos un producto').max(200, 'Máximo 200 líneas'),
    costs: z.array(purchaseCostInputSchema).max(20, 'Máximo 20 costos').default([]),
    /**
     * Lo pagado por los productos, exacto. El costo por unidad de cada línea se redondea
     * al centavo (Bs 215 la docena = 17,9166… c/u); con esto el total del lote es lo que
     * cobró el proveedor. Sin él, la suma de cada línea.
     */
    baseTotal: money.nullable().default(null),
  })
  .superRefine((p, ctx) => {
    if (p.baseTotal !== null) {
      // Cada unidad puede llevar medio centavo de redondeo.
      const units = p.items.reduce((n, i) => n + i.quantity, 0);
      const lines = p.items.reduce((n, i) => n + cents(i.baseCost) * i.quantity, 0);
      if (Math.abs(cents(p.baseTotal) - lines) > units / 2 + 1) {
        ctx.addIssue({ code: 'custom', path: ['baseTotal'], message: 'No coincide con el costo de compra de cada línea' });
      }
    }
    const seen = new Set<string>();
    p.items.forEach((item, i) => {
      const key = `${item.productId}:${item.variantId ?? ''}`;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['items', i, 'productId'], message: 'Ya está en la lista: suma la cantidad en una sola línea' });
      seen.add(key);
    });
  });
export type PurchaseInput = z.infer<typeof purchaseInputSchema>;
export type PurchaseItemInput = z.infer<typeof purchaseItemInputSchema>;
export type PurchaseCostInput = z.infer<typeof purchaseCostInputSchema>;

export const PURCHASE_SORTS = ['purchasedOn'] as const;
export const purchaseListQuerySchema = listQuerySchema(PURCHASE_SORTS, { sort: 'purchasedOn', dir: 'desc' });
export type PurchaseListQuery = z.infer<typeof purchaseListQuerySchema>;

// ---- Cálculo (lo usan la API al guardar y el admin para mostrarlo antes) ----

export interface PurchaseCostBreakdown {
  units: number;
  /** Manufactura que toca a cada unidad (por unidad + lo del lote repartido), en Bs. */
  sharedPerUnit: number;
  /** Costo final por unidad de cada línea, en el orden recibido, en Bs. */
  unitCosts: number[];
  /** Costo total del lote, en Bs (exacto: no sale de redondear por unidad). */
  total: number;
}

/**
 * Reparte la manufactura: lo «por unidad» va entero a cada una y lo del lote, a partes
 * iguales. `baseTotal`, si se da, es lo pagado exacto por los productos.
 */
export function purchaseCosts(
  items: readonly { quantity: number; baseCost: number }[],
  costs: readonly { amount: number; perUnit: boolean }[],
  baseTotal: number | null = null,
): PurchaseCostBreakdown {
  const units = items.reduce((n, i) => n + i.quantity, 0);
  const perUnit = costs.filter((c) => c.perUnit).reduce((n, c) => n + cents(c.amount), 0);
  const lot = costs.filter((c) => !c.perUnit).reduce((n, c) => n + cents(c.amount), 0);
  const shared = perUnit + (units ? lot / units : 0);
  const base = baseTotal !== null ? cents(baseTotal) : items.reduce((n, i) => n + cents(i.baseCost) * i.quantity, 0);
  return {
    units,
    sharedPerUnit: Math.round(shared) / 100,
    unitCosts: items.map((i) => Math.round(cents(i.baseCost) + shared) / 100),
    total: (base + perUnit * units + lot) / 100,
  };
}

// ---- Salida ----

/**
 * Cómo le va a un lote (o a una línea): cada venta sale del lote más antiguo que aún
 * tiene esa prenda (decisión de Oscar 2026-12-22). Importes en Bs.
 */
export interface LotResultsDto {
  /** Vendidas: en pedidos pagados. */
  sold: number;
  /** Apartadas en pedidos que esperan el pago. */
  reserved: number;
  /** Perdidas: merma, conteos y ajustes a la baja. */
  lost: number;
  /** Las que siguen en stock. */
  remaining: number;
  /** Lo cobrado por las vendidas, con su parte de los descuentos (sin el envío). */
  revenue: number;
  /** Lo que costaron las vendidas. */
  soldCost: number;
  /** Lo cobrado menos lo que costaron. */
  profit: number;
  /** Lo que costaron las perdidas. */
  lostCost: number;
  /** Lo que costaron las que quedan. */
  remainingCost: number;
}

/** Todas las compras vigentes juntas (Inventario › Compras). */
export interface PurchasesOverviewDto extends LotResultsDto {
  /** Compras sin anular. */
  lots: number;
  /** Lo que costaron, en total. */
  invested: number;
  units: number;
}

export interface PurchaseSummaryDto {
  id: string;
  number: number;
  purchasedOn: string;
  supplier: string | null;
  units: number;
  total: number;
  /** Productos distintos («Sudadera Cadenas, Polera Lain y 2 más»). */
  products: string;
  cancelledAt: string | null;
  createdAt: string;
  /** null si está anulada. */
  results: LotResultsDto | null;
}

export interface PurchaseItemDto {
  productId: string;
  productName: string;
  productCode: string | null;
  variantId: string | null;
  variantLabel: string | null;
  coverUrl: string | null;
  quantity: number;
  baseCost: number;
  unitCost: number;
  /** null si la compra está anulada. */
  results: LotResultsDto | null;
}

export interface PurchaseCostDto {
  concept: string;
  amount: number;
  perUnit: boolean;
}

export interface PurchaseDto extends PurchaseSummaryDto {
  note: string | null;
  sharedPerUnit: number;
  items: PurchaseItemDto[];
  costs: PurchaseCostDto[];
  createdByEmail: string | null;
  cancelledByEmail: string | null;
}

/** «#0003» */
export const formatPurchaseNumber = (n: number) => `#${String(n).padStart(4, '0')}`;
