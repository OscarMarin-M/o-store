import { Injectable } from '@nestjs/common';
import {
  DELIVERY_TYPE_LABELS,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  LOW_STOCK,
  MONTHLY_FROM_DAYS,
  daysInRange,
  ORDER_CHANNEL_LABELS,
  ORDER_CHANNELS,
  STOCK_REASON_LABELS,
  STORE_CHANNELS,
  type ActivityItemDto,
  type DailyReportDto,
  type DayActivityDto,
  type DaySummaryDto,
  type DeliveryType,
  type HomeSalesDto,
  type LowStockItemDto,
  type OrderChannel,
  type OrderStatus,
  type PaymentMethod,
  type SalesBreakdownDto,
  type SalesPointDto,
  type SalesProfitDto,
  type SalesReportDto,
  type SalesTotalsDto,
  type StoreHomeDto,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type RawBuilder } from 'kysely';
import { todayInLaPaz } from '../common/today';
import { expensesIn } from '../expenses/expenses.service';
import { TenantDbService } from '../catalog/tenant-db.service';
import { loadCostBook, type CostBook } from '../inventory/cost-book';
import { expirySql } from '../orders/order-expiry';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

/** Estados que cuentan como venta: pagado y lo que viene después. */
const SALE_STATUSES: OrderStatus[] = ['paid', 'preparing', 'ready_for_pickup', 'shipped', 'delivered'];

/** Día del pago en hora de La Paz. */
const paidDay = sql<string>`(orders.paid_at at time zone 'America/La_Paz')::date`;
const createdDay = sql<string>`(orders.created_at at time zone 'America/La_Paz')::date`;
const eventDay = sql<string>`(order_events.created_at at time zone 'America/La_Paz')::date`;
/** Un cambio o devolución cuenta el día en que se hizo, no el de la venta. */
const returnDay = sql<string>`(order_returns.created_at at time zone 'America/La_Paz')::date`;
const movementDay = sql<string>`(stock_movements.created_at at time zone 'America/La_Paz')::date`;
const asText = (day: RawBuilder<string>) => sql<string>`to_char(${day}, 'YYYY-MM-DD')`;
/** Tope de filas de la bitácora de un día. */
const ACTIVITY_LIMIT = 500;

/** Suma días a una fecha AAAA-MM-DD. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Todos los tramos (días o primeros de mes) entre dos fechas, ambas incluidas. */
export function periods(from: string, to: string, granularity: 'day' | 'month'): string[] {
  const out: string[] = [];
  if (granularity === 'day') {
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  while (d.toISOString().slice(0, 10) <= to) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const money = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

/**
 * Inicio y Reportes. Todo sale de los pedidos: una venta es un pedido pagado (no
 * cancelado) y cuenta el día de su pago en La Paz. Los cambios y devoluciones suman o
 * restan su diferencia el día en que se hacen.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly tenants: TenantDbService) {}

  // ---- Reporte de ventas ----

  async sales(storeId: string, from: string, to: string): Promise<SalesReportDto> {
    const { db } = await this.tenants.forStore(storeId);
    const days = daysInRange(from, to);
    const previousTo = addDays(from, -1);
    const previousFrom = addDays(previousTo, -(days - 1));
    const granularity = days >= MONTHLY_FROM_DAYS ? 'month' : 'day';

    const [totals, previous, series, topProducts, byChannel, byDelivery, byCity, byPayment, customers, book] =
      await Promise.all([
        this.totals(db, from, to),
        this.totals(db, previousFrom, previousTo),
        this.series(db, from, to, granularity),
        this.topProducts(db, from, to),
        this.breakdown(db, from, to, sql<OrderChannel>`m.channel`),
        this.byDelivery(db, from, to),
        this.byCity(db, from, to),
        this.breakdown(db, from, to, sql<PaymentMethod | null>`m.payment_method`),
        this.customers(db, from, to),
        loadCostBook(db),
      ]);
    const [expenses, previousExpenses, profit, previousProfit] = await Promise.all([
      expensesIn(db, from, to),
      expensesIn(db, previousFrom, previousTo),
      this.profit(db, book, from, to),
      this.profit(db, book, previousFrom, previousTo),
    ]);
    return {
      from,
      to,
      previousFrom,
      previousTo,
      totals,
      previous,
      profit,
      previousProfit,
      expenses,
      previousExpenses: previousExpenses.total,
      granularity,
      series,
      topProducts,
      byChannel,
      byDelivery,
      byCity,
      byPayment,
      customers,
    };
  }

  // ---- Día a día y bitácora ----

  async daily(storeId: string, from: string, to: string): Promise<DailyReportDto> {
    const { db } = await this.tenants.forStore(storeId);
    return this.dailyIn(db, from, to);
  }

  private async dailyIn(db: Db, from: string, to: string): Promise<DailyReportDto> {
    const [sales, created, closed] = await Promise.all([
      this.income(db, from, to)
        .select(['m.day', 'm.channel', sql<string>`sum(m.sale)`.as('sales'), sql<string>`sum(m.amount)`.as('revenue')])
        .groupBy(['m.day', 'm.channel'])
        .execute(),
      db
        .selectFrom('orders')
        .select([asText(createdDay).as('day'), sql<string>`count(*)`.as('n')])
        .where(createdDay, '>=', from)
        .where(createdDay, '<=', to)
        .groupBy(sql`1`)
        .execute(),
      db
        .selectFrom('orderEvents')
        .select([asText(eventDay).as('day'), 'orderEvents.toStatus', sql<string>`count(distinct order_events.order_id)`.as('n')])
        .where('orderEvents.type', '=', 'status')
        .where('orderEvents.toStatus', 'in', ['delivered', 'cancelled'])
        .where(eventDay, '>=', from)
        .where(eventDay, '<=', to)
        .groupBy([sql`1`, 'orderEvents.toStatus'])
        .execute(),
    ]);
    const days = new Map<string, DaySummaryDto>(
      periods(from, to, 'day').map((day) => [day, { day, revenue: 0, sales: 0, newOrders: 0, delivered: 0, cancelled: 0, byChannel: [] }]),
    );
    const channels = new Set<OrderChannel>();
    for (const r of sales) {
      const d = days.get(r.day);
      if (!d) continue;
      const revenue = money(r.revenue);
      d.revenue = money(d.revenue + revenue);
      d.sales += Number(r.sales);
      d.byChannel.push({ channel: r.channel, revenue, sales: Number(r.sales) });
      channels.add(r.channel);
    }
    for (const r of created) {
      const d = days.get(r.day);
      if (d) d.newOrders = Number(r.n);
    }
    for (const r of closed) {
      const d = days.get(r.day);
      if (d && r.toStatus === 'delivered') d.delivered = Number(r.n);
      if (d && r.toStatus === 'cancelled') d.cancelled = Number(r.n);
    }
    const order = (c: OrderChannel) => ORDER_CHANNELS.indexOf(c);
    for (const d of days.values()) d.byChannel.sort((a, b) => order(a.channel) - order(b.channel));
    return { from, to, days: [...days.values()].reverse(), channels: [...channels].sort((a, b) => order(a) - order(b)) };
  }

  async dailyCsv(storeId: string, from: string, to: string): Promise<string> {
    const report = await this.daily(storeId, from, to);
    const channels = ORDER_CHANNELS.filter((c) => report.channels.includes(c));
    const header = ['Día', 'Ventas (Bs)', 'Pedidos pagados', ...channels.map((c) => `${ORDER_CHANNEL_LABELS[c]} (Bs)`), 'Pedidos nuevos', 'Entregados', 'Cancelados'];
    const lines = report.days.map((d) =>
      [
        d.day,
        d.revenue.toFixed(2),
        d.sales,
        ...channels.map((c) => (d.byChannel.find((b) => b.channel === c)?.revenue ?? 0).toFixed(2)),
        d.newOrders,
        d.delivered,
        d.cancelled,
      ]
        .map((v) => csvCell(String(v)))
        .join(';'),
    );
    return '\uFEFF' + [header.map(csvCell).join(';'), ...lines].join('\r\n') + '\r\n';
  }

  /** Todo lo que pasó un día: eventos de pedidos y movimientos de stock hechos a mano. */
  async activity(storeId: string, day: string): Promise<DayActivityDto> {
    const { db } = await this.tenants.forStore(storeId);
    const [report, events, movements] = await Promise.all([
      this.dailyIn(db, day, day),
      db
        .selectFrom('orderEvents')
        .innerJoin('orders', 'orders.id', 'orderEvents.orderId')
        .select([
          'orderEvents.id',
          'orderEvents.createdAt',
          'orderEvents.seq',
          'orderEvents.type',
          'orderEvents.toStatus',
          'orderEvents.message',
          'orderEvents.actorEmail',
          'orderEvents.origin',
          'orders.id as orderId',
          'orders.number',
          'orders.customerName',
          'orders.total',
        ])
        .where(eventDay, '=', day)
        .orderBy('orderEvents.createdAt', 'desc')
        .orderBy('orderEvents.seq', 'desc')
        .limit(ACTIVITY_LIMIT)
        .execute(),
      // Las ventas, cancelaciones y ediciones de pedidos ya salen como eventos del pedido.
      db
        .selectFrom('stockMovements')
        .innerJoin('products', 'products.id', 'stockMovements.productId')
        .select([
          'stockMovements.id',
          'stockMovements.createdAt',
          'stockMovements.seq',
          'stockMovements.reason',
          'stockMovements.delta',
          'stockMovements.stockAfter',
          'stockMovements.note',
          'stockMovements.variantLabel',
          'stockMovements.createdByEmail',
          'stockMovements.origin',
          'products.name',
        ])
        .where('stockMovements.orderId', 'is', null)
        .where(movementDay, '=', day)
        .orderBy('stockMovements.createdAt', 'desc')
        .orderBy('stockMovements.seq', 'desc')
        .limit(ACTIVITY_LIMIT)
        .execute(),
    ]);
    const items: (ActivityItemDto & { seq: number })[] = [
      ...events.map((e) => ({
        id: e.id,
        at: new Date(e.createdAt).toISOString(),
        seq: Number(e.seq),
        kind: 'order' as const,
        text: eventText(e.type, e.toStatus, e.message, e.origin),
        orderId: e.orderId,
        orderNumber: e.number,
        subject: e.customerName,
        amount: money(e.total),
        origin: e.origin,
        actorEmail: e.actorEmail,
      })),
      ...movements.map((m) => ({
        id: m.id,
        at: new Date(m.createdAt).toISOString(),
        seq: Number(m.seq),
        kind: 'stock' as const,
        text: `${STOCK_REASON_LABELS[m.reason]}: ${m.delta > 0 ? '+' : ''}${m.delta} u., quedan ${m.stockAfter}${m.note ? `. ${m.note}` : ''}`,
        orderId: null,
        orderNumber: null,
        subject: m.variantLabel ? `${m.name}, ${m.variantLabel}` : m.name,
        amount: m.delta,
        origin: m.origin,
        actorEmail: m.createdByEmail,
      })),
    ];
    items.sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
    const [summary] = report.days;
    if (!summary) throw new Error('El reporte de un día siempre tiene ese día');
    return {
      summary,
      items: items.slice(0, ACTIVITY_LIMIT).map((item) => {
        const copy: Partial<typeof item> = { ...item };
        delete copy.seq;
        return copy as ActivityItemDto;
      }),
    };
  }

  /** Pedidos pagados del periodo, uno por fila, para descargar en CSV. */
  async salesCsv(storeId: string, from: string, to: string): Promise<string> {
    const { db } = await this.tenants.forStore(storeId);
    const [rows, returns] = await Promise.all([
      this.saleOrders(db, from, to)
      .select([
        'orders.number',
        sql<string>`to_char(orders.paid_at at time zone 'America/La_Paz', 'YYYY-MM-DD HH24:MI')`.as('paidAt'),
        'orders.status',
        'orders.channel',
        'orders.customerName',
        'orders.customerPhone',
        'orders.deliveryType',
        'orders.deliveryMethodName',
        'orders.deliveryCity',
        'orders.paymentMethod',
        'orders.subtotal',
        'orders.deliveryCost',
        'orders.discount',
        'orders.total',
      ])
      .orderBy('orders.paidAt')
      .execute(),
      this.returnsIn(db, from, to)
        .where('orderReturns.difference', '!=', '0')
        .select([
          'orders.number',
          sql<string>`to_char(order_returns.created_at at time zone 'America/La_Paz', 'YYYY-MM-DD HH24:MI')`.as('at'),
          'orders.channel',
          'orders.customerName',
          'orders.customerPhone',
          'orderReturns.paymentMethod',
          'orderReturns.difference',
        ])
        .orderBy('orderReturns.createdAt')
        .execute(),
    ]);
    const header = [
      'Pedido',
      'Pagado',
      'Estado',
      'Canal',
      'Cliente',
      'Teléfono',
      'Entrega',
      'Ciudad',
      'Pago',
      'Subtotal',
      'Envío',
      'Descuento',
      'Total',
    ];
    const lines = rows.map((r) =>
      [
        r.number,
        r.paidAt,
        ORDER_STATUS_LABELS[r.status as OrderStatus],
        ORDER_CHANNEL_LABELS[r.channel],
        r.customerName,
        r.customerPhone,
        r.deliveryMethodName ?? DELIVERY_TYPE_LABELS[r.deliveryType as DeliveryType],
        r.deliveryCity,
        r.paymentMethod ? PAYMENT_METHOD_LABELS[r.paymentMethod as PaymentMethod] : '',
        money(r.subtotal).toFixed(2),
        money(r.deliveryCost).toFixed(2),
        money(r.discount).toFixed(2),
        money(r.total).toFixed(2),
      ]
        .map(csvCell)
        .join(';'),
    );
    // Una línea por cambio o devolución con dinero: así la suma del archivo es la del reporte.
    for (const r of returns) {
      const amount = money(r.difference).toFixed(2);
      lines.push(
        [r.number, r.at, 'Cambio o devolución', ORDER_CHANNEL_LABELS[r.channel], r.customerName, r.customerPhone, '', '', r.paymentMethod ? PAYMENT_METHOD_LABELS[r.paymentMethod] : '', amount, '0.00', '0.00', amount]
          .map(csvCell)
          .join(';'),
      );
    }
    // BOM para que Excel lea las tildes; «;» porque Excel en español usa la coma decimal.
    return '﻿' + [header.join(';'), ...lines].join('\r\n') + '\r\n';
  }

  private saleOrders(db: Db, from: string, to: string) {
    return db
      .selectFrom('orders')
      .where('orders.status', 'in', SALE_STATUSES)
      .where('orders.paidAt', 'is not', null)
      .where(paidDay, '>=', from)
      .where(paidDay, '<=', to);
  }

  private returnsIn(db: Db, from: string, to: string) {
    return db
      .selectFrom('orderReturns')
      .innerJoin('orders', 'orders.id', 'orderReturns.orderId')
      .where(returnDay, '>=', from)
      .where(returnDay, '<=', to);
  }

  /**
   * Dinero del periodo, una fila por venta (`sale` 1) y otra por cambio o devolución (`sale`
   * 0, con lo que sumó o restó). De aquí salen los totales y todos los desgloses, así cuadran.
   */
  private income(db: Db, from: string, to: string) {
    const sales = this.saleOrders(db, from, to).select([
      asText(paidDay).as('day'),
      sql<number>`1`.as('sale'),
      'orders.total as amount',
      'orders.channel',
      'orders.paymentMethod',
      'orders.deliveryType',
      'orders.deliveryMethodName',
      'orders.deliveryCity',
    ]);
    const returns = this.returnsIn(db, from, to).select([
      asText(returnDay).as('day'),
      sql<number>`0`.as('sale'),
      'orderReturns.difference as amount',
      'orders.channel',
      sql<PaymentMethod | null>`coalesce(order_returns.payment_method, orders.payment_method)`.as('paymentMethod'),
      'orders.deliveryType',
      'orders.deliveryMethodName',
      'orders.deliveryCity',
    ]);
    return db.selectFrom(sales.unionAll(returns).as('m'));
  }

  /** Productos del periodo: lo vendido, menos lo que volvió y más lo que se llevó en los cambios. */
  private soldLines(db: Db, from: string, to: string) {
    const sold = this.saleOrders(db, from, to)
      .innerJoin('orderItems', 'orderItems.orderId', 'orders.id')
      .select(['orderItems.productId', 'orderItems.code', 'orderItems.name', 'orderItems.quantity as units', sql<string>`order_items.line_total`.as('revenue')]);
    const sign = sql`case order_return_items.kind when 'taken' then 1 else -1 end`;
    const moved = this.returnsIn(db, from, to)
      .innerJoin('orderReturnItems', 'orderReturnItems.returnId', 'orderReturns.id')
      .select([
        'orderReturnItems.productId',
        'orderReturnItems.code',
        'orderReturnItems.name',
        sql<number>`order_return_items.quantity * ${sign}`.as('units'),
        // A precio de lista, como las líneas de los pedidos.
        sql<string>`order_return_items.unit_price * order_return_items.quantity * ${sign}`.as('revenue'),
      ]);
    return db.selectFrom(sold.unionAll(moved).as('l'));
  }

  /** Ganancia de lo vendido en el periodo: cada unidad con el costo de su lote. */
  private async profit(db: Db, book: CostBook, from: string, to: string): Promise<SalesProfitDto> {
    const [orders, returns] = await Promise.all([
      this.saleOrders(db, from, to).select('orders.id').execute(),
      this.returnsIn(db, from, to).select('orderReturns.id').execute(),
    ]);
    let cost = 0;
    let revenue = 0;
    let uncostedRevenue = 0;
    let costedUnits = 0;
    let uncostedUnits = 0;
    for (const o of [...orders.map((r) => book.orders.get(r.id)), ...returns.map((r) => book.returns.get(r.id))]) {
      if (!o) continue;
      cost += o.costCents;
      revenue += o.costedRevenueCents;
      uncostedRevenue += o.uncostedRevenueCents;
      costedUnits += o.costedUnits;
      uncostedUnits += o.uncostedUnits;
    }
    const bs = (cents: number) => Math.round(cents) / 100;
    return {
      revenue: bs(revenue),
      cost: bs(cost),
      profit: bs(revenue - cost),
      costedUnits,
      uncostedUnits,
      uncostedRevenue: bs(uncostedRevenue),
    };
  }

  private async totals(db: Db, from: string, to: string): Promise<SalesTotalsDto> {
    const [o, u] = await Promise.all([
      this.income(db, from, to)
        .select([
          sql<string>`coalesce(sum(m.sale), 0)`.as('orders'),
          sql<string>`coalesce(sum(m.amount) filter (where m.sale = 1), 0)`.as('sold'),
          sql<string>`count(*) filter (where m.sale = 0)`.as('returns'),
          sql<string>`coalesce(sum(m.amount) filter (where m.sale = 0), 0)`.as('returned'),
        ])
        .executeTakeFirstOrThrow(),
      this.soldLines(db, from, to)
        .select(sql<string>`coalesce(sum(l.units), 0)`.as('units'))
        .executeTakeFirstOrThrow(),
    ]);
    const orders = Number(o.orders);
    const sold = money(o.sold);
    const returned = money(o.returned);
    return {
      orders,
      revenue: money(sold + returned),
      units: Number(u.units),
      averageOrder: orders ? money(sold / orders) : 0,
      returns: { count: Number(o.returns), amount: returned },
    };
  }

  private async series(db: Db, from: string, to: string, granularity: 'day' | 'month'): Promise<SalesPointDto[]> {
    const bucket = granularity === 'day' ? sql<string>`m.day` : sql<string>`left(m.day, 7) || '-01'`;
    const rows = await this.income(db, from, to)
      .select([
        bucket.as('period'),
        sql<string>`sum(m.sale)`.as('orders'),
        sql<string>`sum(m.amount)`.as('revenue'),
      ])
      .groupBy(sql`1`)
      .execute();
    const byPeriod = new Map(rows.map((r) => [r.period, r]));
    return periods(from, to, granularity).map((period) => {
      const r = byPeriod.get(period);
      return { period, orders: Number(r?.orders ?? 0), revenue: money(r?.revenue) };
    });
  }

  private async topProducts(db: Db, from: string, to: string) {
    const rows = await this.soldLines(db, from, to)
      .leftJoin('products', 'products.id', 'l.productId')
      .select([
        sql<string | null>`(array_agg(l.product_id::text))[1]`.as('productId'),
        sql<string>`coalesce(max(products.name), max(l.name))`.as('name'),
        sql<string>`coalesce(max(products.code), min(l.code))`.as('code'),
        sql<string>`sum(l.units)`.as('units'),
        sql<string>`sum(l.revenue)`.as('revenue'),
      ])
      .groupBy(sql`coalesce(l.product_id::text, l.code)`)
      .having(sql<boolean>`sum(l.units) > 0`)
      .orderBy(sql`sum(l.revenue)`, 'desc')
      .orderBy(sql`sum(l.units)`, 'desc')
      .limit(10)
      .execute();
    return rows.map((r) => ({
      productId: r.productId,
      code: r.code,
      name: r.name,
      units: Number(r.units),
      revenue: money(r.revenue),
    }));
  }

  private async breakdown<K extends string | null>(
    db: Db,
    from: string,
    to: string,
    key: RawBuilder<K>,
  ): Promise<SalesBreakdownDto<K>[]> {
    const rows = await this.income(db, from, to)
      .select([key.as('key'), sql<string>`sum(m.sale)`.as('orders'), sql<string>`sum(m.amount)`.as('revenue')])
      .groupBy(sql`1`)
      .having(sql<boolean>`sum(m.sale) > 0 or sum(m.amount) <> 0`)
      .orderBy(sql`sum(m.amount)`, 'desc')
      .execute();
    return rows.map((r) => ({ key: r.key as K, orders: Number(r.orders), revenue: money(r.revenue) }));
  }

  /** Por forma de entrega; los pedidos sin forma guardada van como «Recojo» o «Envío». */
  private async byDelivery(db: Db, from: string, to: string): Promise<SalesBreakdownDto<string>[]> {
    const rows = await this.income(db, from, to)
      .select([
        'm.deliveryMethodName',
        'm.deliveryType',
        sql<string>`sum(m.sale)`.as('orders'),
        sql<string>`sum(m.amount)`.as('revenue'),
      ])
      .groupBy(['m.deliveryMethodName', 'm.deliveryType'])
      .having(sql<boolean>`sum(m.sale) > 0 or sum(m.amount) <> 0`)
      .execute();
    const merged = new Map<string, SalesBreakdownDto<string>>();
    for (const r of rows) {
      const key = r.deliveryMethodName ?? DELIVERY_TYPE_LABELS[r.deliveryType as DeliveryType];
      const item = merged.get(key) ?? { key, orders: 0, revenue: 0 };
      item.orders += Number(r.orders);
      item.revenue = money(item.revenue + Number(r.revenue));
      merged.set(key, item);
    }
    return [...merged.values()].sort((a, b) => b.revenue - a.revenue);
  }

  /** Ciudades de los envíos, sin distinguir mayúsculas ni espacios de más. */
  private async byCity(db: Db, from: string, to: string): Promise<SalesBreakdownDto<string>[]> {
    const city = sql<string>`initcap(lower(btrim(m.delivery_city)))`;
    const rows = await this.income(db, from, to)
      .where('m.deliveryType', '=', 'delivery')
      .where(sql`nullif(btrim(m.delivery_city), '')`, 'is not', null)
      .select([city.as('key'), sql<string>`sum(m.sale)`.as('orders'), sql<string>`sum(m.amount)`.as('revenue')])
      .groupBy(sql`1`)
      .having(sql<boolean>`sum(m.sale) > 0 or sum(m.amount) <> 0`)
      .orderBy(sql`sum(m.amount)`, 'desc')
      .limit(8)
      .execute();
    return rows.map((r) => ({ key: r.key, orders: Number(r.orders), revenue: money(r.revenue) }));
  }

  /** Clientes que compraron en el periodo: nuevos si su primera compra cae dentro. */
  private async customers(db: Db, from: string, to: string): Promise<{ new: number; returning: number }> {
    const buyers = db
      .selectFrom('orders')
      .where('orders.status', 'in', SALE_STATUSES)
      .where('orders.paidAt', 'is not', null)
      .where('orders.customerId', 'is not', null)
      .where(paidDay, '<=', to)
      .select([sql<string>`min(${paidDay})::text`.as('first')])
      .groupBy('orders.customerId')
      .having(sql`max(${paidDay})`, '>=', from);
    const row = await db
      .selectFrom(buyers.as('buyers'))
      .select([
        sql<string>`count(*) filter (where buyers.first >= ${from})`.as('new'),
        sql<string>`count(*) filter (where buyers.first < ${from})`.as('returning'),
      ])
      .executeTakeFirstOrThrow();
    return { new: Number(row.new), returning: Number(row.returning) };
  }

  // ---- Inicio ----

  async home(storeId: string, withSales: boolean, now = new Date()): Promise<StoreHomeDto> {
    const { db } = await this.tenants.forStore(storeId);
    const settings = await db
      .selectFrom('settings')
      .select(['unpaidOrderHours', 'paymentQrPath'])
      .executeTakeFirstOrThrow();

    const [attention, lowStock, recentOrders, hasPublished, hasDelivery, sales] = await Promise.all([
      this.attention(db, settings.unpaidOrderHours, now),
      this.lowStock(db),
      db
        .selectFrom('orders')
        .select(['id', 'number', 'status', 'customerName', 'total', 'paymentProofAt', 'createdAt'])
        .orderBy('createdAt', 'desc')
        .limit(6)
        .execute(),
      db.selectFrom('products').select('id').where('status', '=', 'active').limit(1).executeTakeFirst(),
      db.selectFrom('deliveryMethods').select('id').where('active', '=', true).limit(1).executeTakeFirst(),
      withSales ? this.homeSales(db, now) : Promise.resolve(null),
    ]);

    return {
      attention,
      lowStock: lowStock.items,
      lowStockTotal: lowStock.total,
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status as OrderStatus,
        customerName: o.customerName,
        total: money(o.total),
        proofToReview: o.status === 'pending_payment' && !!o.paymentProofAt,
        createdAt: o.createdAt.toISOString(),
      })),
      setup: {
        hasPublishedProducts: !!hasPublished,
        hasDeliveryMethods: !!hasDelivery,
        hasPaymentQr: !!settings.paymentQrPath,
      },
      sales,
    };
  }

  private async attention(db: Db, unpaidHours: number | null, now: Date): Promise<StoreHomeDto['attention']> {
    const soon = new Date(now.getTime() + 6 * 3_600_000);
    const row = await db
      .selectFrom('orders')
      .select([
        sql<string>`count(*) filter (where status = 'pending_payment' and payment_proof_at is not null)`.as('toReview'),
        sql<string>`count(*) filter (where status in ('paid', 'preparing'))`.as('toPrepare'),
        sql<string>`count(*) filter (where status in ('ready_for_pickup', 'shipped') and not (status = 'shipped' and delivery_carrier is not null))`.as('toDeliver'),
        (unpaidHours
          ? sql<string>`count(*) filter (where status = 'pending_payment' and channel in (${sql.join([...STORE_CHANNELS])}) and payment_proof_at is null and ${expirySql('orders', unpaidHours)} < ${soon})`
          : sql<string>`0`
        ).as('expiringSoon'),
      ])
      .executeTakeFirstOrThrow();
    return {
      toReview: Number(row.toReview),
      toPrepare: Number(row.toPrepare),
      toDeliver: Number(row.toDeliver),
      expiringSoon: Number(row.expiringSoon),
    };
  }

  /** Publicados con stock (no bajo pedido) con LOW_STOCK unidades o menos: los 8 más bajos y el total. */
  private async lowStock(db: Db): Promise<{ items: LowStockItemDto[]; total: number }> {
    const [simple, variants] = await Promise.all([
      db
        .selectFrom('products')
        .select(['id', 'name', 'stock', sql<string>`count(*) over ()`.as('total')])
        .where('status', '=', 'active')
        .where('madeToOrder', '=', false)
        .where(sql`cardinality(option_names)`, '=', 0)
        .where('stock', '<=', LOW_STOCK)
        .orderBy('stock')
        .orderBy('name')
        .limit(8)
        .execute(),
      db
        .selectFrom('productVariants')
        .innerJoin('products', 'products.id', 'productVariants.productId')
        .select([
          'products.id',
          'products.name',
          'productVariants.optionValues',
          'productVariants.stock',
          sql<string>`count(*) over ()`.as('total'),
        ])
        .where('products.status', '=', 'active')
        .where('products.madeToOrder', '=', false)
        .where(sql`cardinality(products.option_names)`, '>', 0)
        .where('productVariants.stock', '<=', LOW_STOCK)
        .orderBy('productVariants.stock')
        .orderBy('products.name')
        .orderBy('productVariants.position')
        .limit(8)
        .execute(),
    ]);
    const items: LowStockItemDto[] = [
      ...simple.map((p) => ({ productId: p.id, name: p.name, variantLabel: null, stock: p.stock })),
      ...variants.map((v) => ({ productId: v.id, name: v.name, variantLabel: v.optionValues.join(' / '), stock: v.stock })),
    ]
      .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name, 'es'))
      .slice(0, 8);
    const total = Number(simple[0]?.total ?? 0) + Number(variants[0]?.total ?? 0);
    return { items, total };
  }

  private async homeSales(db: Db, now: Date): Promise<HomeSalesDto> {
    const today = todayInLaPaz(now);
    const weekFrom = addDays(today, -6);
    const [todayTotals, week, previousWeek, days] = await Promise.all([
      this.totals(db, today, today),
      this.totals(db, weekFrom, today),
      this.totals(db, addDays(weekFrom, -7), addDays(weekFrom, -1)),
      this.series(db, weekFrom, today, 'day'),
    ]);
    return { today: todayTotals, week, previousWeek, days };
  }
}

/** Celda de CSV: entre comillas si hace falta; evita que Excel ejecute fórmulas. */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Una línea de la bitácora para un evento de pedido. */
function eventText(type: string, toStatus: OrderStatus | null, message: string | null, origin: string): string {
  if (type === 'status' && toStatus) return `Pasó a «${ORDER_STATUS_LABELS[toStatus]}»${message ? `: ${message}` : ''}`;
  if (type === 'created') return message ?? 'Pedido creado';
  if (type === 'note') return origin === 'admin' ? `Nota: ${message ?? ''}` : (message ?? 'Nota');
  return message ?? 'Pedido editado';
}
