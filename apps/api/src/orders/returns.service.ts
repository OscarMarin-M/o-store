import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PAYMENT_METHOD_LABELS,
  bobText,
  canReturn,
  differenceText,
  fieldError,
  photoAt,
  returnValueCents,
  type OrderDto,
  type OrderReturnInput,
  type ReturnableLineDto,
  type ReturnOptionsDto,
} from '@o-stores/contracts';
import type { QueryCreator, Selectable } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { TenantDbService } from '../catalog/tenant-db.service';
import { AppConfig } from '../config/app-config';
import type { OrdersTable, TenantDB } from '../database/types';
import { recordStock } from '../inventory/stock-ledger';
import { fromCents } from './order-money';
import { releaseStock, takeStock, type StockItem } from './order-stock';
import { OrdersService } from './orders.service';

type Db = QueryCreator<TenantDB>;

/** Una línea que el cliente puede devolver, con lo que hace falta para mover su stock. */
interface HeldLine extends ReturnableLineDto {
  source: { orderItemId: string | null; takenItemId: string | null };
  productId: string | null;
  variantId: string | null;
}

/**
 * Cambios y devoluciones de pedidos entregados. El pedido no cambia (la venta fue la que fue):
 * lo que vuelve, lo que se lleva y la diferencia quedan en `order_returns`, con su stock y su
 * línea en el historial, todo en la misma transacción.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly orders: OrdersService,
    private readonly config: AppConfig,
  ) {}

  /** Lo que el cliente todavía tiene de este pedido. */
  async options(storeId: string, orderId: string): Promise<ReturnOptionsDto> {
    const { db } = await this.tenants.forStore(storeId);
    const order = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst();
    if (!order) throw new NotFoundException('Pedido no encontrado');
    this.assertReturnable(order);
    const held = await this.held(db, order);
    return {
      lines: held.map(({ lineId, code, name, variantLabel, coverUrl, unitPrice, quantity, returned, paidShare, stockTracked }) => ({
        lineId,
        code,
        name,
        variantLabel,
        coverUrl,
        unitPrice,
        quantity,
        returned,
        paidShare,
        stockTracked,
      })),
    };
  }

  async create(storeId: string, orderId: string, input: OrderReturnInput, user: AuthUser): Promise<OrderDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const order = await this.orders.lock(db, orderId, input.version);
      this.assertReturnable(order);

      const held = new Map((await this.held(db, order)).map((l) => [l.lineId, l]));
      const returned = input.returned.map((r, i) => {
        const line = held.get(r.lineId);
        if (!line) throw new BadRequestException(fieldError(`returned.${i}`, 'Esa línea no es de este pedido; recarga la página'));
        const left = line.quantity - line.returned;
        if (r.quantity > left) {
          throw new BadRequestException(fieldError(`returned.${i}`, left ? `Solo le quedan ${left} por devolver` : 'Ya lo devolvió'));
        }
        return { ...line, units: r.quantity, condition: r.condition, valueCents: returnValueCents(line, r.quantity) };
      });
      const lines = input.taken.map((t) => ({ ...t, notes: null, designs: [] }));
      const { items: taken, rate } = lines.length
        ? await this.orders.resolveItems(db, lines, 'admin', tenant.storeId, 'taken')
        : { items: [], rate: null };

      const returnedCents = returned.reduce((sum, r) => sum + r.valueCents, 0);
      const takenCents = taken.reduce((sum, t) => sum + t.unitCents * t.quantity, 0);
      const difference = fromCents(takenCents - returnedCents);
      if (difference !== 0 && !input.paymentMethod) {
        throw new BadRequestException(
          fieldError('paymentMethod', difference > 0 ? 'Elige cómo paga la diferencia' : 'Elige cómo le devuelves la diferencia'),
        );
      }
      const paymentMethod = difference === 0 ? null : input.paymentMethod;

      const { id: returnId } = await db
        .insertInto('orderReturns')
        .values({
          orderId,
          returnedTotal: fromCents(returnedCents),
          takenTotal: fromCents(takenCents),
          difference,
          paymentMethod,
          exchangeRate: rate,
          note: input.note,
          createdBy: user.id,
          createdByEmail: user.email,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const common = (l: { productId: string | null; variantId: string | null; code: string; name: string; variantLabel: string | null; stockTracked: boolean }) => ({
        returnId,
        productId: l.productId,
        variantId: l.variantId,
        code: l.code,
        name: l.name,
        variantLabel: l.variantLabel,
        stockTracked: l.stockTracked,
      });
      await db
        .insertInto('orderReturnItems')
        .values([
          ...returned.map((r, position) => ({
            ...common(r),
            kind: 'returned' as const,
            ...r.source,
            condition: r.condition,
            unitPrice: r.unitPrice,
            quantity: r.units,
            lineTotal: fromCents(r.valueCents),
            position,
          })),
          ...taken.map((t, i) => ({
            ...common(t),
            kind: 'taken' as const,
            orderItemId: null,
            takenItemId: null,
            condition: null,
            unitPrice: fromCents(t.unitCents),
            quantity: t.quantity,
            lineTotal: fromCents(t.unitCents * t.quantity),
            position: returned.length + i,
          })),
        ])
        .execute();

      // Primero vuelve todo; lo dañado sale enseguida como merma; al final, lo que se lleva
      // (puede ser justo la talla que acaba de volver).
      const ctx = { orderId, returnId, actor: user, origin: 'admin' } as const;
      const back = byProduct(returned.filter((r) => r.stockTracked).map((r) => ({ ...r, quantity: r.units })));
      const restocked = await releaseStock(db, back);
      await recordStock(db, restocked, { ...ctx, reason: 'return' });
      const stored = new Set(restocked.map((c) => `${c.productId}/${c.variantId ?? ''}`));
      const damaged = byProduct(returned.filter((r) => r.condition === 'damaged').map((r) => ({ ...r, quantity: r.units }))).filter((d) =>
        stored.has(`${d.productId}/${d.variantId ?? ''}`),
      );
      await recordStock(db, await takeStock(db, damaged, 'returned'), { ...ctx, reason: 'loss', note: 'Volvió dañado' });
      await recordStock(db, await takeStock(db, taken, 'taken'), { ...ctx, reason: 'exchange' });

      const delivered = order.status !== 'delivered';
      await db
        .updateTable('orders')
        // Una encomienda que vuelve es que llegó: queda entregada y ya no se puede cancelar.
        .set({ ...(delivered ? { status: 'delivered' as const } : {}), version: order.version + 1, updatedAt: new Date() })
        .where('id', '=', orderId)
        .execute();
      if (delivered) {
        await this.orders.event(db, orderId, user, { type: 'status', fromStatus: order.status, toStatus: 'delivered', message: 'El cliente lo recibió: registró un cambio' }, 'admin');
      }
      const paid = paymentMethod ? `${differenceText(difference, bobText)} (${PAYMENT_METHOD_LABELS[paymentMethod]})` : differenceText(0, bobText);
      const message = [
        `Devolvió ${returned.map((r) => `${r.units} × ${label(r)}${r.condition === 'damaged' ? ' (dañada)' : ''}`).join(', ')}`,
        taken.length ? `Se llevó ${taken.map((t) => `${t.quantity} × ${label(t)}`).join(', ')}` : null,
        paid,
        input.note,
      ]
        .filter(Boolean)
        .join('. ');
      await this.orders.event(db, orderId, user, { type: 'return', message }, 'admin');
    });
    return this.orders.get(storeId, orderId);
  }

  private assertReturnable(order: Selectable<OrdersTable>): void {
    if (!canReturn(order)) {
      throw new ConflictException('Los cambios se registran cuando el cliente ya tiene su pedido. Antes, edítalo o cancélalo');
    }
  }

  /** Líneas del pedido y de cambios anteriores, con lo que ya devolvió de cada una. */
  private async held(db: Db, order: Selectable<OrdersTable>): Promise<HeldLine[]> {
    const [items, moved] = await Promise.all([
      db
        .selectFrom('orderItems as i')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .select(['i.id', 'i.productId', 'i.variantId', 'i.variantLabel', 'i.code', 'i.name', 'i.unitPrice', 'i.quantity', 'i.stockTracked', 'p.images'])
        .where('i.orderId', '=', order.id)
        .orderBy('i.position')
        .execute(),
      db
        .selectFrom('orderReturnItems as i')
        .innerJoin('orderReturns as r', 'r.id', 'i.returnId')
        .leftJoin('products as p', 'p.id', 'i.productId')
        .select([
          'i.id',
          'i.kind',
          'i.orderItemId',
          'i.takenItemId',
          'i.productId',
          'i.variantId',
          'i.variantLabel',
          'i.code',
          'i.name',
          'i.unitPrice',
          'i.quantity',
          'i.stockTracked',
          'p.images',
        ])
        .where('r.orderId', '=', order.id)
        .orderBy('r.createdAt')
        .orderBy('i.position')
        .execute(),
    ]);
    const back = new Map<string, number>();
    for (const m of moved) {
      const from = m.orderItemId ?? m.takenItemId;
      if (m.kind === 'returned' && from) back.set(from, (back.get(from) ?? 0) + m.quantity);
    }
    const subtotal = Number(order.subtotal);
    const share = subtotal > 0 ? Math.max(0, subtotal - Number(order.discount)) / subtotal : 0;
    const line = (i: (typeof items)[number], paidShare: number, source: HeldLine['source']): HeldLine => ({
      lineId: i.id,
      source,
      productId: i.productId,
      variantId: i.variantId,
      code: i.code,
      name: i.name,
      variantLabel: i.variantLabel,
      coverUrl: photoAt(this.config.publicAssetUrl(i.images?.[0] ?? null), 640),
      unitPrice: Number(i.unitPrice),
      quantity: i.quantity,
      returned: back.get(i.id) ?? 0,
      paidShare,
      stockTracked: i.stockTracked,
    });
    return [
      ...items.map((i) => line(i, share, { orderItemId: i.id, takenItemId: null })),
      // Lo que se llevó en un cambio lo pagó entero.
      ...moved.filter((m) => m.kind === 'taken').map((m) => line(m, 1, { orderItemId: null, takenItemId: m.id })),
    ];
  }
}

const label = (l: { name: string; variantLabel: string | null }) => (l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name);

/** Junta las líneas del mismo producto y variante: un solo movimiento de stock por cada uno. */
function byProduct(lines: (Omit<StockItem, 'productId'> & { productId: string | null; name: string })[]) {
  const merged = new Map<string, StockItem & { name: string; index: number }>();
  lines.forEach((l, index) => {
    if (!l.productId) return;
    const key = `${l.productId}/${l.variantId ?? l.variantLabel ?? ''}`;
    const same = merged.get(key);
    if (same) same.quantity += l.quantity;
    else merged.set(key, { productId: l.productId, variantId: l.variantId, variantLabel: l.variantLabel, name: l.name, quantity: l.quantity, stockTracked: l.stockTracked, index });
  });
  return [...merged.values()];
}
