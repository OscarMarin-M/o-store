// Sin zod: lo importan las tiendas (`@o-stores/contracts/payment-reference`).

/**
 * N.º de transacción del banco tal como se guarda: mayúsculas, solo letras y cifras
 * («tr-0045 812» = «TR0045812»), para que el mismo número escrito distinto no pase por otro.
 */
export function normalizePaymentReference(text: string): string {
  return text.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/**
 * Glosa o concepto que el cliente escribe al pagar, para que la tienda encuentre el pago
 * en su banco: «Pedido 0012». Sin «#», que algunas apps de banco no aceptan.
 */
export function paymentConcept(orderNumber: number): string {
  return `Pedido ${String(orderNumber).padStart(4, '0')}`;
}
