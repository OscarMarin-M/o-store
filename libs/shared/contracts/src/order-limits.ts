/**
 * Tope de unidades de un mismo producto (sumando tallas y colores) en una compra de la
 * tienda online (decisión de Oscar 2026-12-22). Un pedido sin pagar aparta stock hasta que
 * vence: sin tope, un invitado podría dejar un producto agotado para todos. Los pedidos
 * más grandes se coordinan por WhatsApp y se registran desde el admin, que no tiene tope.
 * Ota lo recibe al pedir los datos de la tienda (`limits` en assistant.ts): cambiarlo aquí basta.
 * Sin zod: lo importan las tiendas (`@o-stores/contracts/order-limits`).
 */
export const MAX_UNITS_PER_PRODUCT = 10;

/** Posición de la primera línea con la que un producto pasa del tope; -1 si ninguno pasa. */
export function lineOverLimit(items: readonly { productId: string; quantity: number }[]): number {
  const units = new Map<string, number>();
  return items.findIndex((item) => {
    const total = (units.get(item.productId) ?? 0) + item.quantity;
    units.set(item.productId, total);
    return total > MAX_UNITS_PER_PRODUCT;
  });
}
