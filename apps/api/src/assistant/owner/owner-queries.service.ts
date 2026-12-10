import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DELIVERY_TYPE_LABELS,
  formatOrderNumber,
  ORDER_STATUS_LABELS,
  orderListQuerySchema,
  OWNER_SALES_PERIOD_LABELS,
  PAYMENT_METHOD_LABELS,
  type OrderDto,
  type OrderListItemDto,
  type OwnerMoneyDto,
  type OwnerOrderDto,
  type OwnerOrderListDto,
  type OwnerOrderSummaryDto,
  type OwnerOverviewDto,
  type OwnerSalesDto,
  type OwnerSalesPeriod,
  type OwnerStockItemDto,
  type RecentOrderDto,
  type SalesTotalsDto,
} from '@o-stores/contracts';
import { TenantDbService } from '../../catalog/tenant-db.service';
import { OrdersService } from '../../orders/orders.service';
import { addDays, ReportsService, todayInLaPaz } from '../../reports/reports.service';

/** Canales de venta en palabras (un canal nuevo sin etiqueta se muestra tal cual). */
const CHANNEL_TEXT: Record<string, string> = { online: 'Tienda online', admin: 'Desde el admin', counter: 'Mostrador' };

const VIEW_TEXT: Record<string, string> = {
  open: 'Pedidos abiertos',
  to_collect: 'Esperan el pago',
  to_prepare: 'Por preparar',
  to_deliver: 'Por entregar',
  delivered: 'Entregados',
  cancelled: 'Cancelados',
  all: 'Todos los pedidos',
};

const money = (t: SalesTotalsDto): OwnerMoneyDto => ({
  revenue: t.revenue,
  orders: t.orders,
  units: t.units,
  averageOrder: t.averageOrder,
});

/** Primer y último día (La Paz) de un periodo. */
export function periodRange(period: OwnerSalesPeriod, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 8)}01`;
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'this_month':
      return { from: monthStart, to: today };
    case 'last_month': {
      const to = addDays(monthStart, -1);
      return { from: `${to.slice(0, 8)}01`, to };
    }
  }
}

/**
 * Consultas de Ota en nombre del dueño. Solo leen, y reutilizan Inicio, Reportes
 * y Pedidos: lo que Ota responde es lo mismo que el dueño ve en el admin.
 */
@Injectable()
export class OwnerQueriesService {
  constructor(
    private readonly reports: ReportsService,
    private readonly orders: OrdersService,
    private readonly tenants: TenantDbService,
  ) {}

  async overview(storeId: string): Promise<OwnerOverviewDto> {
    const home = await this.reports.home(storeId, true);
    const sales = home.sales;
    const zero: OwnerMoneyDto = { revenue: 0, orders: 0, units: 0, averageOrder: 0 };
    return {
      attention: home.attention,
      today: sales ? money(sales.today) : zero,
      last7: sales ? money(sales.week) : zero,
      previous7: sales ? money(sales.previousWeek) : zero,
      lowStock: home.lowStock.map((i) => ({ name: i.variantLabel ? `${i.name}, ${i.variantLabel}` : i.name, stock: i.stock })),
      lowStockTotal: home.lowStockTotal,
      recentOrders: home.recentOrders.map(recentSummary),
    };
  }

  async sales(storeId: string, period: OwnerSalesPeriod, now = new Date()): Promise<OwnerSalesDto> {
    const { from, to } = periodRange(period, todayInLaPaz(now));
    const report = await this.reports.sales(storeId, from, to);
    return {
      period,
      periodText: OWNER_SALES_PERIOD_LABELS[period],
      from,
      to,
      totals: money(report.totals),
      previous: money(report.previous),
      topProducts: report.topProducts.slice(0, 5).map((p) => ({ name: p.name, units: p.units, revenue: p.revenue })),
      byChannel: report.byChannel.map((b) => ({ label: CHANNEL_TEXT[b.key] ?? b.key, orders: b.orders, revenue: b.revenue })),
      byPayment: report.byPayment.map((b) => ({
        label: b.key ? PAYMENT_METHOD_LABELS[b.key] : 'Sin indicar',
        orders: b.orders,
        revenue: b.revenue,
      })),
    };
  }

  async orderList(storeId: string, view: string, q: string): Promise<OwnerOrderListDto> {
    const query = orderListQuerySchema.parse({ view, ...(q ? { q } : {}), pageSize: 25 });
    const page = await this.orders.list(storeId, query);
    return { viewText: VIEW_TEXT[view] ?? view, total: page.total, items: page.items.slice(0, 10).map(listSummary) };
  }

  async order(storeId: string, number: number): Promise<OwnerOrderDto> {
    const { db } = await this.tenants.forStore(storeId);
    const row = await db.selectFrom('orders').select('id').where('number', '=', number).executeTakeFirst();
    if (!row) throw new NotFoundException(`No existe el pedido ${formatOrderNumber(number)}`);
    return orderDetail(await this.orders.get(storeId, row.id));
  }

  async stock(storeId: string, q: string): Promise<OwnerStockItemDto[]> {
    const rows = await this.orders.sellable(storeId, q);
    return rows.slice(0, 15).map((r) => ({
      name: r.variantLabel ? `${r.name}, ${r.variantLabel}` : r.name,
      code: r.code,
      stock: r.stock,
      priceBob: r.priceBob,
      published: r.status === 'active',
    }));
  }
}

function recentSummary(o: RecentOrderDto): OwnerOrderSummaryDto {
  return {
    code: formatOrderNumber(o.number),
    statusText: ORDER_STATUS_LABELS[o.status],
    customerName: o.customerName,
    total: o.total,
    units: 0,
    proofToReview: o.proofToReview,
    createdAt: o.createdAt,
  };
}

function listSummary(o: OrderListItemDto): OwnerOrderSummaryDto {
  return {
    code: formatOrderNumber(o.number),
    statusText: ORDER_STATUS_LABELS[o.status],
    customerName: o.customerName,
    total: o.total,
    units: o.itemCount,
    proofToReview: o.proofToReview,
    createdAt: o.createdAt,
  };
}

function orderDetail(o: OrderDto): OwnerOrderDto {
  const delivery = [o.deliveryMethodName ?? DELIVERY_TYPE_LABELS[o.deliveryType], o.deliveryZoneName, o.deliveryCity, o.deliveryCarrier]
    .filter(Boolean)
    .join(', ');
  return {
    code: formatOrderNumber(o.number),
    statusText: ORDER_STATUS_LABELS[o.status],
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    total: o.total,
    units: o.items.reduce((n, i) => n + i.quantity, 0),
    proofToReview: o.status === 'pending_payment' && o.paymentProof !== null,
    createdAt: o.createdAt,
    channelText: CHANNEL_TEXT[o.channel] ?? o.channel,
    deliveryText: delivery,
    shipmentReference: o.shipmentReference,
    paymentText: o.paymentMethod ? PAYMENT_METHOD_LABELS[o.paymentMethod] : null,
    paidAt: o.paidAt,
    subtotal: o.subtotal,
    discount: o.discount,
    deliveryCost: o.deliveryCost,
    customerNote: o.customerNote,
    items: o.items.map((i) => ({
      name: i.variantLabel ? `${i.name}, ${i.variantLabel}` : i.name,
      quantity: i.quantity,
      lineTotal: i.lineTotal,
      madeToOrder: !i.stockTracked,
    })),
    history: [...o.events]
      .reverse()
      .slice(0, 5)
      .map((e) => ({ at: e.createdAt, text: eventText(e) })),
  };
}

function eventText(e: OrderDto['events'][number]): string {
  const who = e.actorEmail ? ` (${e.actorEmail})` : '';
  if (e.type === 'status' && e.toStatus) return `Pasó a «${ORDER_STATUS_LABELS[e.toStatus]}»${who}${e.message ? `: ${e.message}` : ''}`;
  if (e.type === 'created') return `Pedido creado${who}`;
  if (e.type === 'note') return `Nota${who}: ${e.message ?? ''}`;
  return `Pedido editado${who}`;
}
