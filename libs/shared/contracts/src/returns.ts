import { z } from 'zod';
import { optionalText } from './customers';
import { PAYMENT_METHODS, isCarrierDispatch, orderItemInputSchema, type OrderStatus, type PaymentMethod } from './orders';

/*
 * Cambios y devoluciones de un pedido ya entregado: qué vuelve (y si vuelve al stock), qué se
 * lleva a cambio y quién paga la diferencia. Las cuentas están aquí para que el resumen del
 * admin y la API den siempre lo mismo.
 */

export const RETURN_CONDITIONS = ['restock', 'damaged'] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];
export const RETURN_CONDITION_LABELS: Record<ReturnCondition, string> = {
  restock: 'Vuelve al stock',
  damaged: 'Está dañada',
};

/** Solo de lo que el cliente ya tiene: entregado, o despachado por encomienda (ahí termina nuestra parte). */
export function canReturn(order: { status: OrderStatus; deliveryCarrier: string | null }): boolean {
  return order.status === 'delivered' || isCarrierDispatch(order);
}

export const orderReturnInputSchema = z
  .strictObject({
    version: z.number().int().min(1),
    returned: z
      .array(
        z.strictObject({
          /** Línea de `ReturnOptionsDto.lines`. */
          lineId: z.uuid(),
          quantity: z.number({ error: 'Escribe la cantidad' }).int('Debe ser un número entero').min(1, 'Al menos 1').max(999),
          condition: z.enum(RETURN_CONDITIONS, { error: 'Elige si vuelve al stock' }),
        }),
      )
      .min(1, 'Marca qué te devuelve')
      .max(100),
    /** Lo que se lleva a cambio, al precio de hoy; vacío si solo devuelve. */
    taken: z.array(orderItemInputSchema.pick({ productId: true, variantId: true, quantity: true })).max(50).default([]),
    /** Cómo se paga la diferencia; obligatorio si la hay. */
    paymentMethod: z.enum(PAYMENT_METHODS).nullable().default(null),
    note: optionalText(500),
  })
  .superRefine((r, ctx) => {
    const repeated = (keys: string[]) => keys.findIndex((k, i) => keys.indexOf(k) !== i);
    const line = repeated(r.returned.map((l) => l.lineId));
    if (line >= 0) ctx.addIssue({ code: 'custom', path: ['returned', line], message: 'Esta línea ya está; cambia la cantidad' });
    const item = repeated(r.taken.map((t) => `${t.productId}/${t.variantId ?? ''}`));
    if (item >= 0) ctx.addIssue({ code: 'custom', path: ['taken', item], message: 'Este producto ya está; cambia la cantidad' });
  });
export type OrderReturnInput = z.infer<typeof orderReturnInputSchema>;

/** Algo que el cliente tiene de este pedido y puede devolver. */
export interface ReturnableLineDto {
  /** Línea del pedido, o de un cambio anterior si se lo llevó entonces. */
  lineId: string;
  code: string;
  name: string;
  variantLabel: string | null;
  coverUrl: string | null;
  unitPrice: number;
  /** Unidades que se llevó y cuántas ya devolvió. */
  quantity: number;
  returned: number;
  /** Parte del precio que pagó de verdad (0 a 1): el descuento del pedido se reparte entre sus productos. */
  paidShare: number;
  /** Los productos bajo pedido no llevan stock: no hay a dónde devolverlos. */
  stockTracked: boolean;
}

export interface ReturnOptionsDto {
  lines: ReturnableLineDto[];
}

/**
 * Lo que vale devolver `quantity` unidades más de una línea, en centavos. Se calcula sobre lo
 * ya devuelto para que devolver de una en una sume justo lo que se pagó por todas.
 */
export function returnValueCents(line: Pick<ReturnableLineDto, 'unitPrice' | 'returned' | 'paidShare'>, quantity: number): number {
  const paid = (units: number) => Math.round(Math.round(line.unitPrice * 100) * units * line.paidShare);
  return paid(line.returned + quantity) - paid(line.returned);
}

/** Frase con el resultado: quién le paga a quién. */
export function differenceText(difference: number, money: (n: number) => string): string {
  if (difference === 0) return 'Cambio sin diferencia';
  return difference > 0 ? `El cliente pagó ${money(difference)}` : `Se le devolvieron ${money(-difference)}`;
}

export interface OrderReturnItemDto {
  kind: 'returned' | 'taken';
  condition: ReturnCondition | null;
  name: string;
  variantLabel: string | null;
  code: string;
  quantity: number;
  lineTotal: number;
}

export interface OrderReturnDto {
  id: string;
  returnedTotal: number;
  takenTotal: number;
  /** takenTotal − returnedTotal: positivo, pagó el cliente; negativo, se le devolvió. */
  difference: number;
  paymentMethod: PaymentMethod | null;
  note: string | null;
  createdByEmail: string | null;
  createdAt: string;
  items: OrderReturnItemDto[];
}
