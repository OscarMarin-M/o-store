import { isStoreChannel, type OrderChannel, type OrderStatus } from '@o-stores/contracts';
import { sql } from 'kysely';

/*
 * Cuándo se cancela solo un pedido sin pagar: el plazo de Ajustes desde que se hizo o,
 * si el equipo le dio más tiempo, `hold_until`. Vencen los que hace el cliente en la
 * tienda; con comprobante enviado, esperan la revisión. Una regla, dos formas: para un
 * pedido ya leído y para filtrar en la base. Si cambia una, cambiar la otra.
 */

export interface ExpiringOrder {
  status: OrderStatus;
  channel: OrderChannel;
  createdAt: Date;
  holdUntil: Date | null;
  paymentProofAt: Date | null;
}

/** Fecha en que se cancela solo; null si no vence. */
export function expiryOf(o: ExpiringOrder, hours: number | null): Date | null {
  if (!hours || o.status !== 'pending_payment' || !isStoreChannel(o.channel) || o.paymentProofAt) return null;
  return o.holdUntil ?? new Date(o.createdAt.getTime() + hours * 3_600_000);
}

/** Vencimiento como expresión de Postgres, sobre las columnas de `orders` (con ese alias). */
export const expirySql = (alias: string, hours: number) =>
  sql<Date>`coalesce(${sql.ref(`${alias}.hold_until`)}, ${sql.ref(`${alias}.created_at`)} + make_interval(hours => ${hours}::int))`;
