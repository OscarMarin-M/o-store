// Sin zod: lo importan las tiendas (`@o-stores/contracts/order-number`).

/** #0042: el número que ven la tienda y el cliente. */
export function formatOrderNumber(n: number): string {
  return `#${String(n).padStart(4, '0')}`;
}
