import type { LotResultsDto, OrderStatus, StockReason } from '@o-stores/contracts';
import type { QueryCreator } from 'kysely';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

/*
 * Costo de lo vendido (decisión de Oscar 2026-12-22): cada venta sale del lote más antiguo
 * que aún tiene esa prenda (FIFO). No se guarda nada nuevo: se recorren en orden los
 * movimientos de stock, que ya dicen qué compra sumó unidades y qué pedido o merma las
 * sacó, y se lleva por producto una cola de «capas» (unidades que entraron juntas, con su
 * costo). Lo que no viene de una compra (stock de antes, entradas a mano) es una capa sin
 * costo: se vende igual, pero no entra en la ganancia.
 */

/** Unidades que entraron juntas. `unitCost` null = sin costo conocido. */
export interface CostLayer {
  /** Línea de compra de la que vienen; null si no vienen de una compra. */
  purchaseItemId: string | null;
  unitCost: number | null;
  remaining: number;
  /** Capa inventada para cuadrar datos incompletos: no vuelve a la cola. */
  phantom?: boolean;
}

export interface LedgerMovement {
  /** Producto y variante: ver `stockKey`. */
  key: string;
  delta: number;
  stockAfter: number;
  reason: StockReason;
  orderId: string | null;
  purchaseId: string | null;
}

export interface Taken {
  layer: CostLayer;
  quantity: number;
}

export interface LedgerResult {
  layers: CostLayer[];
  /** Lo que se lleva cada pedido de cada producto (`orderId|key`), ya sin lo devuelto. */
  orders: Map<string, Taken[]>;
  /** Merma, conteos y ajustes a la baja. */
  lost: Taken[];
}

/**
 * Producto y variante. Al quitar una variante del producto, la base deja su id en null en
 * los movimientos, las compras y los pedidos: se la sigue reconociendo por su nombre
 * («Negro / M»), para no mezclar sus costos con los de otras tallas quitadas.
 */
export const stockKey = (productId: string, variantId: string | null, variantLabel: string | null) =>
  `${productId}|${variantId ?? (variantLabel ? `~${variantLabel}` : '')}`;

/**
 * Recorre los movimientos (en el orden en que se hicieron) y reparte cada salida entre
 * las capas, la más antigua primero. `purchaseLines` da, por `purchaseId|key`, la línea
 * de compra y su costo por unidad.
 */
export function runCostLedger(
  movements: readonly LedgerMovement[],
  purchaseLines: ReadonlyMap<string, { purchaseItemId: string; unitCost: number }>,
): LedgerResult {
  const queues = new Map<string, CostLayer[]>();
  const layers: CostLayer[] = [];
  const orders = new Map<string, Taken[]>();
  const lost: Taken[] = [];
  const layer = (purchaseItemId: string | null, unitCost: number | null, remaining: number, phantom = false): CostLayer => {
    const l: CostLayer = { purchaseItemId, unitCost, remaining, ...(phantom ? { phantom } : {}) };
    layers.push(l);
    return l;
  };
  /** Saca `quantity` de la cola, la capa más antigua primero. */
  const takeFifo = (queue: CostLayer[], quantity: number, into: Taken[]) => {
    let need = quantity;
    for (const l of queue) {
      if (need === 0) break;
      const q = Math.min(l.remaining, need);
      if (q === 0) continue;
      l.remaining -= q;
      into.push({ layer: l, quantity: q });
      need -= q;
    }
    // No debería pasar (el stock nunca baja de 0); si faltan datos, sin costo.
    if (need > 0) into.push({ layer: layer(null, null, 0, true), quantity: need });
  };

  for (const m of movements) {
    let queue = queues.get(m.key);
    if (!queue) {
      queue = [];
      queues.set(m.key, queue);
      // Stock de antes del primer movimiento anotado: el más antiguo, sin costo.
      const before = m.stockAfter - m.delta;
      if (before > 0) queue.push(layer(null, null, before));
    }
    const line = m.reason === 'purchase' && m.purchaseId ? purchaseLines.get(`${m.purchaseId}|${m.key}`) : undefined;

    if (m.delta > 0) {
      if (line) {
        queue.push(layer(line.purchaseItemId, line.unitCost, m.delta));
      } else if ((m.reason === 'cancel' || m.reason === 'order_edit') && m.orderId) {
        // Vuelve a las capas de las que salió (lo último que se llevó, primero).
        const rest = giveBack(orders.get(`${m.orderId}|${m.key}`), m.delta);
        if (rest > 0) queue.unshift(layer(null, null, rest));
      } else {
        queue.push(layer(null, null, m.delta));
      }
      continue;
    }

    let need = -m.delta;
    if (line) {
      // Compra anulada: salen sus propias unidades; no cuentan como perdidas.
      for (const l of queue) {
        if (l.purchaseItemId !== line.purchaseItemId) continue;
        const q = Math.min(l.remaining, need);
        l.remaining -= q;
        need -= q;
      }
      if (need > 0) takeFifo(queue, need, lost);
      continue;
    }
    if (m.orderId && (m.reason === 'sale' || m.reason === 'order_edit')) {
      const k = `${m.orderId}|${m.key}`;
      const taken = orders.get(k) ?? [];
      orders.set(k, taken);
      takeFifo(queue, need, taken);
    } else {
      takeFifo(queue, need, lost);
    }
  }
  return { layers, orders, lost };
}

/** Devuelve unidades a sus capas, de la última tomada a la primera; da lo que no cupo. */
function giveBack(taken: Taken[] | undefined, quantity: number): number {
  let rest = quantity;
  while (rest > 0 && taken?.length) {
    const last = taken[taken.length - 1];
    if (last.layer.phantom) {
      taken.pop();
      continue;
    }
    const q = Math.min(last.quantity, rest);
    last.layer.remaining += q;
    last.quantity -= q;
    if (last.quantity === 0) taken.pop();
    rest -= q;
  }
  return rest;
}

// ---- Con la base de la tienda ----

/** Estados que cuentan como venta (como en Reportes). */
const SOLD: readonly OrderStatus[] = ['paid', 'preparing', 'ready_for_pickup', 'shipped', 'delivered'];

/** Costo y cobro de un pedido vendido. Importes en centavos. */
export interface OrderCost {
  costCents: number;
  costedUnits: number;
  costedRevenueCents: number;
  uncostedUnits: number;
  uncostedRevenueCents: number;
}

export interface CostBook {
  /** Por línea de compra. */
  lines: Map<string, LotResultsDto>;
  /** Por compra (suma de sus líneas). */
  purchases: Map<string, LotResultsDto>;
  /** Por pedido vendido (pagado y no cancelado). */
  orders: Map<string, OrderCost>;
}

interface Tally {
  sold: number;
  reserved: number;
  lost: number;
  remaining: number;
  revenue: number;
  soldCost: number;
  lostCost: number;
  remainingCost: number;
}
const emptyTally = (): Tally => ({ sold: 0, reserved: 0, lost: 0, remaining: 0, revenue: 0, soldCost: 0, lostCost: 0, remainingCost: 0 });
const bs = (cents: number) => Math.round(cents) / 100;

/** Pasa una cuenta en centavos a Bs. */
export function toLotResults(t: Tally): LotResultsDto {
  return {
    sold: t.sold,
    reserved: t.reserved,
    lost: t.lost,
    remaining: t.remaining,
    revenue: bs(t.revenue),
    soldCost: bs(t.soldCost),
    profit: bs(t.revenue - t.soldCost),
    lostCost: bs(t.lostCost),
    remainingCost: bs(t.remainingCost),
  };
}

/** Suma varios resultados (ya en Bs). */
export function addLotResults(list: readonly LotResultsDto[]): LotResultsDto {
  const sum = (f: (r: LotResultsDto) => number) => Math.round(list.reduce((n, r) => n + f(r) * 100, 0)) / 100;
  return {
    sold: list.reduce((n, r) => n + r.sold, 0),
    reserved: list.reduce((n, r) => n + r.reserved, 0),
    lost: list.reduce((n, r) => n + r.lost, 0),
    remaining: list.reduce((n, r) => n + r.remaining, 0),
    revenue: sum((r) => r.revenue),
    soldCost: sum((r) => r.soldCost),
    profit: sum((r) => r.profit),
    lostCost: sum((r) => r.lostCost),
    remainingCost: sum((r) => r.remainingCost),
  };
}

/**
 * Lee movimientos, compras y pedidos de la tienda y calcula cómo le va a cada lote y
 * cuánto costó lo vendido en cada pedido. Una tienda pequeña tiene pocos miles de
 * movimientos: se calcula entero en cada consulta.
 */
export async function loadCostBook(db: Db): Promise<CostBook> {
  const [movements, purchaseItems, orderItems] = await Promise.all([
    db
      .selectFrom('stockMovements')
      .select(['productId', 'variantId', 'variantLabel', 'delta', 'stockAfter', 'reason', 'orderId', 'purchaseId'])
      .orderBy('seq')
      .execute(),
    db
      .selectFrom('purchaseItems')
      .innerJoin('purchases', 'purchases.id', 'purchaseItems.purchaseId')
      .select([
        'purchaseItems.id',
        'purchaseItems.purchaseId',
        'purchaseItems.productId',
        'purchaseItems.variantId',
        'purchaseItems.variantLabel',
        'purchaseItems.quantity',
        'purchaseItems.unitCost',
        'purchases.total',
      ])
      .execute(),
    db
      .selectFrom('orderItems')
      .innerJoin('orders', 'orders.id', 'orderItems.orderId')
      .select([
        'orderItems.orderId',
        'orderItems.productId',
        'orderItems.variantId',
        'orderItems.variantLabel',
        'orderItems.quantity',
        'orderItems.lineTotal',
        'orders.status',
        'orders.subtotal',
        'orders.discount',
      ])
      .where('orders.status', '!=', 'cancelled')
      .execute(),
  ]);

  // El costo guardado por unidad va redondeado al centavo. Se ajusta para que las unidades
  // del lote sumen justo lo que se pagó: vendido + perdido + lo que queda = lo invertido.
  const rounded = new Map<string, number>();
  for (const i of purchaseItems) rounded.set(i.purchaseId, (rounded.get(i.purchaseId) ?? 0) + Number(i.unitCost) * i.quantity);
  const exactCost = (i: (typeof purchaseItems)[number]) => {
    const sum = rounded.get(i.purchaseId) ?? 0;
    return sum > 0 ? (Number(i.unitCost) * Number(i.total)) / sum : Number(i.unitCost);
  };
  const purchaseLines = new Map(
    purchaseItems.map((i) => [
      `${i.purchaseId}|${stockKey(i.productId, i.variantId, i.variantLabel)}`,
      { purchaseItemId: i.id, unitCost: exactCost(i) },
    ]),
  );
  const ledger = runCostLedger(
    movements.map((m) => ({
      key: stockKey(m.productId, m.variantId, m.variantLabel),
      delta: m.delta,
      stockAfter: m.stockAfter,
      reason: m.reason as StockReason,
      orderId: m.orderId,
      purchaseId: m.purchaseId,
    })),
    purchaseLines,
  );

  // Cobro por unidad de cada producto en cada pedido, con su parte del descuento.
  const sales = new Map<string, { orderId: string; status: OrderStatus; quantity: number; revenueCents: number }>();
  for (const i of orderItems) {
    if (!i.productId) continue;
    const subtotal = Number(i.subtotal);
    const factor = subtotal > 0 ? Math.max(0, subtotal - Number(i.discount)) / subtotal : 0;
    const k = `${i.orderId}|${stockKey(i.productId, i.variantId, i.variantLabel)}`;
    const s = sales.get(k) ?? { orderId: i.orderId, status: i.status as OrderStatus, quantity: 0, revenueCents: 0 };
    s.quantity += i.quantity;
    s.revenueCents += Number(i.lineTotal) * 100 * factor;
    sales.set(k, s);
  }

  const tallies = new Map<string, Tally>();
  const tally = (id: string) => {
    let t = tallies.get(id);
    if (!t) tallies.set(id, (t = emptyTally()));
    return t;
  };
  const orders = new Map<string, OrderCost>();

  for (const [k, s] of sales) {
    const sold = SOLD.includes(s.status);
    if (!sold && s.status !== 'pending_payment') continue;
    const taken = ledger.orders.get(k) ?? [];
    const perUnit = s.quantity ? s.revenueCents / s.quantity : 0;
    if (!sold) {
      for (const t of taken) if (t.layer.purchaseItemId) tally(t.layer.purchaseItemId).reserved += t.quantity;
      continue;
    }
    const order = orders.get(s.orderId) ?? { costCents: 0, costedUnits: 0, costedRevenueCents: 0, uncostedUnits: 0, uncostedRevenueCents: 0 };
    orders.set(s.orderId, order);
    let covered = 0;
    for (const t of taken) {
      covered += t.quantity;
      if (t.layer.purchaseItemId) {
        const line = tally(t.layer.purchaseItemId);
        line.sold += t.quantity;
        line.revenue += perUnit * t.quantity;
        line.soldCost += (t.layer.unitCost ?? 0) * 100 * t.quantity;
      }
      if (t.layer.unitCost !== null) {
        order.costCents += t.layer.unitCost * 100 * t.quantity;
        order.costedUnits += t.quantity;
        order.costedRevenueCents += perUnit * t.quantity;
      } else {
        order.uncostedUnits += t.quantity;
        order.uncostedRevenueCents += perUnit * t.quantity;
      }
    }
    // Bajo pedido o vendido antes de anotar movimientos: sin costo.
    const rest = Math.max(0, s.quantity - covered);
    order.uncostedUnits += rest;
    order.uncostedRevenueCents += perUnit * rest;
  }
  for (const t of ledger.lost) {
    if (!t.layer.purchaseItemId) continue;
    const line = tally(t.layer.purchaseItemId);
    line.lost += t.quantity;
    line.lostCost += (t.layer.unitCost ?? 0) * 100 * t.quantity;
  }
  for (const l of ledger.layers) {
    if (!l.purchaseItemId || !l.remaining) continue;
    const line = tally(l.purchaseItemId);
    line.remaining += l.remaining;
    line.remainingCost += (l.unitCost ?? 0) * 100 * l.remaining;
  }

  const lines = new Map<string, LotResultsDto>();
  // La compra suma sus líneas sin redondear: así no arrastra un centavo por cada una.
  const byPurchase = new Map<string, Tally>();
  for (const i of purchaseItems) {
    const line = tallies.get(i.id) ?? emptyTally();
    lines.set(i.id, toLotResults(line));
    const total = byPurchase.get(i.purchaseId) ?? emptyTally();
    byPurchase.set(i.purchaseId, total);
    for (const k of Object.keys(total) as (keyof Tally)[]) total[k] += line[k];
  }
  const purchases = new Map([...byPurchase].map(([id, t]) => [id, toLotResults(t)]));
  return { lines, purchases, orders };
}
