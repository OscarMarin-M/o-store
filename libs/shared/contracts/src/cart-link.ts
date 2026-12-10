/*
 * Enlace a la tienda con el carrito lleno: «/?carrito=<código>». Lo arma la API
 * cuando Ota (WhatsApp) cierra una venta y lo abre la tienda, que pide los
 * datos frescos de cada producto (el precio nunca viaja en el enlace).
 * Sin zod: la tienda lo importa desde @o-stores/contracts/cart-link.
 */

export const CART_LINK_PARAM = 'carrito';

export interface CartLinkItem {
  /** Dirección del producto (slug). */
  slug: string;
  variantId: string | null;
  quantity: number;
}

const toBase64Url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (code: string): string => {
  const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

export function encodeCartLink(items: CartLinkItem[]): string {
  return toBase64Url(JSON.stringify(items.map((i) => [i.slug, i.variantId, i.quantity])));
}

/** Lee el código; lo que no tenga forma válida se ignora (enlace manipulado o viejo). */
export function decodeCartLink(code: string | null | undefined): CartLinkItem[] {
  if (!code || code.length > 4000) return [];
  try {
    const raw = JSON.parse(fromBase64Url(code)) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (r): r is [string, string | null, number] =>
          Array.isArray(r) &&
          typeof r[0] === 'string' &&
          (r[1] === null || typeof r[1] === 'string') &&
          Number.isInteger(r[2]),
      )
      .slice(0, 10)
      .map(([slug, variantId, quantity]) => ({ slug: slug.slice(0, 200), variantId, quantity: Math.min(20, Math.max(1, quantity)) }));
  } catch {
    return [];
  }
}
