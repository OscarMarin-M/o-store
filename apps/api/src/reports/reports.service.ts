import { Injectable } from '@nestjs/common';
import {
  DELIVERY_TYPE_LABELS,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  LOW_STOCK,
  MONTHLY_FROM_DAYS,
  daysInRange,
  ORDER_CHANNEL_LABELS,
  type DeliveryType,
  type HomeSalesDto,
  type LowStockItemDto,
  type OrderChannel,
  type OrderStatus,
  type PaymentMethod,
  type SalesBreakdownDto,
  type SalesPointDto,
  type SalesReportDto,
  type SalesTotalsDto,
  type StoreHomeDto,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type RawBuilder } from 'kysely';
import { TenantDbService } from '../catalog/tenant-db.service';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

/** Estados que cuentan como venta: pagado y lo que viene después. */
const SALE_STATUSES: OrderStatus[] = ['paid', 'preparing', 'ready_for_pickup', 'shipped', 'delivered'];

/** Día del pago en hora de La Paz. */
const paidDay = sql<string>`(orders.paid_at at time zone 'America/La_Paz')::date`;

/** Hoy en La Paz, AAAA-MM-DD. */
export function todayInLaPaz(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(now);
}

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
 * cancelado) y cuenta el día de su pago en La Paz.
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

    const [totals, previous, series, topProducts, byChannel, byDelivery, byCity, byPayment, customers] =
      await Promise.all([
        this.totals(db, from, to),
        this.totals(db, previousFrom, previousTo),
        this.series(db, from, to, granularity),
        this.topProducts(db, from, to),
        this.breakdown(db, from, to, sql<OrderChannel>`orders.channel`),
        this.byDelivery(db, from, to),
        this.byCity(db, from, to),
        this.breakdown(db, from, to, sql<PaymentMethod | null>`orders.payment_method`),
        this.customers(db, from, to),
      ]);
    return {
      from,
      to,
      previousFrom,
      previousTo,
      totals,
      previous,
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

  /** Pedidos pagados del periodo, uno por fila, para descargar en CSV. */
  async salesCsv(storeId: string, from: string, to: string): Promise<string> {
    const { db } = await this.tenants.forStore(storeId);
    const rows = await this.saleOrders(db, from, to)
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
      .execute();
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

  private async totals(db: Db, from: string, to: string): Promise<SalesTotalsDto> {
    const [o, u] = await Promise.all([
      this.saleOrders(db, from, to)
        .select([sql<string>`count(*)`.as('orders'), sql<string>`coalesce(sum(orders.total), 0)`.as('revenue')])
        .executeTakeFirstOrThrow(),
      this.saleOrders(db, from, to)
        .innerJoin('orderItems', 'orderItems.orderId', 'orders.id')
        .select(sql<string>`coalesce(sum(order_items.quantity), 0)`.as('units'))
        .executeTakeFirstOrThrow(),
    ]);
    const orders = Number(o.orders);
    const revenue = money(o.revenue);
    return { orders, revenue, units: Number(u.units), averageOrder: orders ? money(revenue / orders) : 0 };
  }

  private async series(db: Db, from: string, to: string, granularity: 'day' | 'month'): Promise<SalesPointDto[]> {
    const bucket =
      granularity === 'day'
        ? sql<string>`to_char(${paidDay}, 'YYYY-MM-DD')`
        : sql<string>`to_char(date_trunc('month', ${paidDay}), 'YYYY-MM-DD')`;
    const rows = await this.saleOrders(db, from, to)
      .select([
        bucket.as('period'),
        sql<string>`count(*)`.as('orders'),
        sql<string>`sum(orders.total)`.as('revenue'),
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
    const rows = await this.saleOrders(db, from, to)
      .innerJoin('orderItems', 'orderItems.orderId', 'orders.id')
      .leftJoin('products', 'products.id', 'orderItems.productId')
      .select([
        sql<string | null>`(array_agg(order_items.product_id::text))[1]`.as('productId'),
        sql<string>`coalesce(max(products.name), max(order_items.name))`.as('name'),
        sql<string>`coalesce(max(products.code), min(order_items.code))`.as('code'),
        sql<string>`sum(order_items.quantity)`.as('units'),
        sql<string>`sum(order_items.line_total)`.as('revenue'),
      ])
      .groupBy(sql`coalesce(order_items.product_id::text, order_items.code)`)
      .orderBy(sql`sum(order_items.line_total)`, 'desc')
      .orderBy(sql`sum(order_items.quantity)`, 'desc')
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
    const rows = await this.saleOrders(db, from, to)
      .select([key.as('key'), sql<string>`count(*)`.as('orders'), sql<string>`sum(orders.total)`.as('revenue')])
      .groupBy(sql`1`)
      .orderBy(sql`sum(orders.total)`, 'desc')
      .execute();
    return rows.map((r) => ({ key: r.key as K, orders: Number(r.orders), revenue: money(r.revenue) }));
  }

  /** Por forma de entrega; los pedidos sin forma guardada van como «Recojo» o «Envío». */
  private async byDelivery(db: Db, from: string, to: string): Promise<SalesBreakdownDto<string>[]> {
    const rows = await this.saleOrders(db, from, to)
      .select([
        'orders.deliveryMethodName',
        'orders.deliveryType',
        sql<string>`count(*)`.as('orders'),
        sql<string>`sum(orders.total)`.as('revenue'),
      ])
      .groupBy(['orders.deliveryMethodName', 'orders.deliveryType'])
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
    const city = sql<string>`initcap(lower(btrim(orders.delivery_city)))`;
    const rows = await this.saleOrders(db, from, to)
      .where('orders.deliveryType', '=', 'delivery')
      .where(sql`nullif(btrim(orders.delivery_city), '')`, 'is not', null)
      .select([city.as('key'), sql<string>`count(*)`.as('orders'), sql<string>`sum(orders.total)`.as('revenue')])
      .groupBy(sql`1`)
      .orderBy(sql`sum(orders.total)`, 'desc')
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
    // Vence en menos de 6 h: creado antes de ahora + 6 h − plazo.
    const cutoff = unpaidHours === null ? null : new Date(now.getTime() + (6 - unpaidHours) * 3_600_000);
    const row = await db
      .selectFrom('orders')
      .select([
        sql<string>`count(*) filter (where status = 'pending_payment' and payment_proof_at is not null)`.as('toReview'),
        sql<string>`count(*) filter (where status in ('paid', 'preparing'))`.as('toPrepare'),
        sql<string>`count(*) filter (where status in ('ready_for_pickup', 'shipped'))`.as('toDeliver'),
        (cutoff
          ? sql<string>`count(*) filter (where status = 'pending_payment' and channel = 'online' and payment_proof_at is null and created_at < ${cutoff})`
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

