import { z } from 'zod';
import type { ExpenseSummaryDto } from './expenses';
import type { ActionOrigin, OrderChannel, OrderStatus, PaymentMethod } from './orders';

/*
 * Inicio y Reportes. Una venta es un pedido pagado (pagado, en preparación,
 * listo, enviado o entregado; nunca cancelado) y cuenta el día de su pago, en
 * hora de La Paz. Los importes son en BOB, como los pedidos.
 */

/** Rango máximo de un reporte, en días. */
export const MAX_REPORT_DAYS = 731;
/** Desde cuántos días el gráfico agrupa por mes en vez de por día. */
export const MONTHLY_FROM_DAYS = 93;
/** Unidades o menos para avisar de stock bajo. */
export const LOW_STOCK = 3;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD');

/** Días entre dos fechas AAAA-MM-DD, contando ambas. */
export function daysInRange(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

export const salesReportQuerySchema = z
  .object({ from: isoDay, to: isoDay })
  .refine((q) => q.from <= q.to, { path: ['to'], message: 'El final no puede ser antes del inicio' })
  .refine((q) => daysInRange(q.from, q.to) <= MAX_REPORT_DAYS, {
    path: ['from'],
    message: 'Elige un periodo de dos años como mucho',
  });
export type SalesReportQuery = z.infer<typeof salesReportQuerySchema>;

export interface SalesTotalsDto {
  /** Suma de los totales (con envío y descuento), más la diferencia de los cambios y devoluciones hechos esos días. */
  revenue: number;
  /** Cambios y devoluciones del periodo: cuántos y cuánto sumaron o restaron (ya está en `revenue`). */
  returns: { count: number; amount: number };
  orders: number;
  units: number;
  /** Lo cobrado por los pedidos (sin cambios ni devoluciones) / orders; 0 sin pedidos. */
  averageOrder: number;
}

export interface SalesPointDto {
  /** Primer día del tramo: AAAA-MM-DD (día o mes). */
  period: string;
  revenue: number;
  orders: number;
}

export interface SalesBreakdownDto<K extends string | null = string | null> {
  key: K;
  orders: number;
  revenue: number;
}

export interface TopProductDto {
  /** null si el producto ya no existe; se agrupa por código. */
  productId: string | null;
  code: string;
  name: string;
  units: number;
  /** Suma de las líneas (sin envío ni descuento del pedido). */
  revenue: number;
}

/**
 * Ganancia de lo vendido en el periodo: cada prenda cuesta lo que costó en su lote (la
 * venta sale del lote más antiguo que la tenía). Lo que no tiene costo (stock de antes
 * de registrar compras, bajo pedido) se cuenta aparte y no entra en la ganancia.
 */
export interface SalesProfitDto {
  /** Lo cobrado por las unidades con costo, con su parte de los descuentos (sin envío). */
  revenue: number;
  cost: number;
  /** revenue − cost. */
  profit: number;
  costedUnits: number;
  uncostedUnits: number;
  /** Lo cobrado por las unidades sin costo. */
  uncostedRevenue: number;
}

export interface SalesReportDto {
  from: string;
  to: string;
  /** Mismo número de días justo antes. */
  previousFrom: string;
  previousTo: string;
  totals: SalesTotalsDto;
  previous: SalesTotalsDto;
  profit: SalesProfitDto;
  previousProfit: SalesProfitDto;
  /** Gastos del negocio en el periodo (no incluyen la mercadería, que ya está en la ganancia). */
  expenses: ExpenseSummaryDto;
  previousExpenses: number;
  granularity: 'day' | 'month';
  /** Todos los tramos del periodo, también los que no tienen ventas. */
  series: SalesPointDto[];
  topProducts: TopProductDto[];
  byChannel: SalesBreakdownDto<OrderChannel>[];
  /** Por forma de entrega (su nombre al vender; si no lo tiene, recojo o envío). */
  byDelivery: SalesBreakdownDto<string>[];
  /** Ciudades de destino de los envíos (las 8 con más ingresos). */
  byCity: SalesBreakdownDto<string>[];
  byPayment: SalesBreakdownDto<PaymentMethod | null>[];
  /** Clientes con su primera compra en el periodo, y los que ya habían comprado antes. */
  customers: { new: number; returning: number };
}

// ---- Inicio ----

export interface LowStockItemDto {
  productId: string;
  name: string;
  /** «M / Negro»; null si el producto no tiene variantes. */
  variantLabel: string | null;
  stock: number;
}

export interface RecentOrderDto {
  id: string;
  number: number;
  status: OrderStatus;
  customerName: string;
  total: number;
  proofToReview: boolean;
  createdAt: string;
}

export interface HomeSalesDto {
  today: SalesTotalsDto;
  /** Últimos 7 días contando hoy, y los 7 anteriores. */
  week: SalesTotalsDto;
  previousWeek: SalesTotalsDto;
  /** Ingresos de cada uno de los últimos 7 días, de más antiguo a hoy. */
  days: SalesPointDto[];
}

export interface StoreHomeDto {
  attention: {
    /** Esperan el pago y ya tienen comprobante. */
    toReview: number;
    /** Pagados o en preparación. */
    toPrepare: number;
    /** Listos para recoger o enviados, sin entregar. */
    toDeliver: number;
    /** Online, sin pagar ni comprobante, que se cancelan solos en las próximas 6 horas. */
    expiringSoon: number;
  };
  lowStock: LowStockItemDto[];
  lowStockTotal: number;
  recentOrders: RecentOrderDto[];
  /** Lo que le falta a la tienda para vender (el admin lo muestra al dueño). */
  setup: { hasPublishedProducts: boolean; hasDeliveryMethods: boolean; hasPaymentQr: boolean };
  /** Solo para el dueño (y el super_admin); null para el personal. */
  sales: HomeSalesDto | null;
}

// ---- Día a día y bitácora ----

/** Lo que pasó en un día (La Paz). Las ventas cuentan el día del pago; el resto, el día en que ocurrió. */
export interface DaySummaryDto {
  /** AAAA-MM-DD */
  day: string;
  /** Ventas: pedidos pagados ese día (no cancelados después). */
  revenue: number;
  sales: number;
  /** Pedidos creados ese día, por cualquier canal. */
  newOrders: number;
  delivered: number;
  cancelled: number;
  /** Ingresos de ese día por canal (solo los que vendieron). */
  byChannel: { channel: OrderChannel; revenue: number; sales: number }[];
}

export interface DailyReportDto {
  from: string;
  to: string;
  /** Del más reciente al más antiguo, incluidos los días sin movimiento. */
  days: DaySummaryDto[];
  /** Canales con ventas en el periodo, para las columnas. */
  channels: OrderChannel[];
}

export const dayActivityQuerySchema = z.object({ day: isoDay });

export interface ActivityItemDto {
  id: string;
  at: string;
  kind: 'order' | 'stock';
  /** «Pedido creado», «Pasó a Enviado: guía 123», «Entrada de 10 u.»… */
  text: string;
  orderId: string | null;
  orderNumber: number | null;
  /** Cliente del pedido o producto del movimiento. */
  subject: string | null;
  /** Total del pedido (eventos de pedido) o cambio de stock con signo (movimientos). */
  amount: number | null;
  origin: ActionOrigin;
  actorEmail: string | null;
}

export interface DayActivityDto {
  summary: DaySummaryDto;
  /** Del más reciente al más antiguo. */
  items: ActivityItemDto[];
}
