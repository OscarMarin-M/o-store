import { BadRequestException } from '@nestjs/common';
import { fieldError } from '@o-stores/contracts';

/*
 * Los importes se suman en centavos (enteros): en JavaScript 0.1 + 0.2 no da 0.3,
 * y en un total de pedido un centavo de más o de menos es un error visible.
 */

/** 12.5 o '12.50' (numeric de Postgres) → 1250. */
export const cents = (value: number | string): number => Math.round(Number(value) * 100);

export const fromCents = (value: number): number => value / 100;

/** Subtotal, descuento, envío y total del pedido, en BOB. */
export function orderTotals(
  subtotalCents: number,
  input: { discount: number; deliveryCost: number },
): { subtotal: number; discount: number; deliveryCost: number; total: number } {
  const discount = cents(input.discount);
  const delivery = cents(input.deliveryCost);
  if (discount > subtotalCents) {
    throw new BadRequestException(
      fieldError('discount', 'El descuento no puede ser mayor que el subtotal'),
    );
  }
  return {
    subtotal: fromCents(subtotalCents),
    discount: fromCents(discount),
    deliveryCost: fromCents(delivery),
    total: fromCents(subtotalCents - discount + delivery),
  };
}
