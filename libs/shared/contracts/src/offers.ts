// Sin zod: lo usan las tiendas (tarjetas y ficha). Importar con @o-stores/contracts/offers.

/** Descuento de una oferta en % entero (130 → 100 = 23). 0 si no hay oferta. */
export function discountPercent(price: number, compareAt: number | null): number {
  return compareAt && compareAt > price ? Math.round((1 - price / compareAt) * 100) : 0;
}
