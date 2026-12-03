import { RenderMode, ServerRoute } from '@angular/ssr';

/**
 * Todo se pinta en el servidor en cada visita: catálogo, precios y stock cambian.
 * Una dirección que no es de la tienda responde 404 (para buscadores y enlaces rotos).
 */
const PAGES = ['', 'productos', 'categoria/:slug', 'producto/:slug', 'pagar', 'mis-pedidos', 'pedido/:token'];

export const serverRoutes: ServerRoute[] = [
  ...PAGES.map((path): ServerRoute => ({ path, renderMode: RenderMode.Server })),
  { path: '**', renderMode: RenderMode.Server, status: 404 },
];
