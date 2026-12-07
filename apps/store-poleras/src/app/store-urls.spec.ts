import { cleanHost, hostPort, isLocalHost, robotsTxt, sitemapXml, storeOrigin } from '@o-stores/storefront-core/store-urls';

// Funciones de storefront-core (la librería no tiene objetivo de pruebas propio).
describe('direcciones de la tienda', () => {
  it('limpia el host de las cabeceras', () => {
    expect(cleanHost('Poleras.Localhost:4300')).toBe('poleras.localhost');
    expect(cleanHost('tienda.com.bo, proxy.interno')).toBe('tienda.com.bo');
    expect(cleanHost(undefined)).toBe('');
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('')).toBe(true);
    expect(isLocalHost('tienda.com.bo')).toBe(false);
    expect(hostPort('poleras.localhost:4300')).toBe('4300');
    expect(hostPort('tienda.com.bo')).toBeNull();
  });

  it('arma el origen canónico sin el puerto habitual', () => {
    expect(storeOrigin('tienda.com.bo', 'https', null)).toBe('https://tienda.com.bo');
    expect(storeOrigin('tienda.com.bo', 'https:', '443')).toBe('https://tienda.com.bo');
    expect(storeOrigin('tienda.com.bo', 'https, http', null)).toBe('https://tienda.com.bo');
    expect(storeOrigin('poleras.localhost', 'http:', '4300')).toBe('http://poleras.localhost:4300');
    expect(storeOrigin('tienda.com.bo', null, null)).toBe('http://tienda.com.bo');
  });

  it('robots.txt cierra las páginas privadas y apunta al sitemap', () => {
    const robots = robotsTxt('https://tienda.com.bo');
    expect(robots).toContain('Disallow: /pedido/');
    expect(robots).toContain('Sitemap: https://tienda.com.bo/sitemap.xml');
  });

  it('el sitemap escapa las direcciones', () => {
    const xml = sitemapXml(['https://tienda.com.bo/producto/a&b']);
    expect(xml).toContain('<loc>https://tienda.com.bo/producto/a&amp;b</loc>');
    expect(xml.startsWith('<?xml')).toBe(true);
  });
});
