// Direcciones de una tienda pública, sin Angular: las usan el SSR (Seo,
// StoreContext) y el server.ts de cada tienda (robots.txt, sitemap.xml y la
// redirección al dominio principal).

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/** Dominio de una cabecera Host o X-Forwarded-Host: el primero, sin puerto y en minúsculas. */
export function cleanHost(raw: string | null | undefined): string {
  return (raw ?? '').split(',')[0].trim().replace(/:\d+$/, '').toLowerCase();
}

/** Se entró por localhost (desarrollo): la tienda se busca con el host de respaldo. */
export function isLocalHost(host: string): boolean {
  return !host || LOCAL_HOSTS.includes(host);
}

/** Puerto de una cabecera Host, si lo lleva (en producción suele no llevarlo). */
export function hostPort(raw: string | null | undefined): string | null {
  return (raw ?? '').split(',')[0].trim().match(/:(\d+)$/)?.[1] ?? null;
}

/**
 * Origen canónico de la tienda (https://tienda.com.bo): su dominio principal
 * con el protocolo y el puerto por el que se entró (el puerto solo importa en
 * desarrollo, http://poleras.localhost:4300).
 */
export function storeOrigin(primaryDomain: string, protocol: string | null | undefined, port: string | null): string {
  const scheme = (protocol ?? '').split(',')[0].trim().replace(/:$/, '') === 'https' ? 'https' : 'http';
  const usual = scheme === 'https' ? '443' : '80';
  return `${scheme}://${primaryDomain}${port && port !== usual ? `:${port}` : ''}`;
}

/** Páginas que no deben aparecer en buscadores: pago, pedidos privados y la API. */
export const PRIVATE_PATHS = ['/pagar', '/pedido/', '/mis-pedidos', '/api/'];

export function robotsTxt(origin: string): string {
  return [
    'User-agent: *',
    ...PRIVATE_PATHS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

/** Un buscador acepta hasta 50 000 direcciones por sitemap. */
export const SITEMAP_LIMIT = 50_000;

export function sitemapXml(urls: string[]): string {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.slice(0, SITEMAP_LIMIT).map((url) => `  <url><loc>${escape(url)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
}
