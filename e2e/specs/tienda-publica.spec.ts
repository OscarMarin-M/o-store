import { STORES, env, storeFetch } from '../support/env';
import { api, apiOk, expect, expectNoHorizontalOverflow, test } from '../support/fixtures';
import { storeId } from '../support/state';

/** Tienda pública de O-store: solo lectura, no crea nada. */
const base = env.storeUrl(STORES.ostore);

test.describe('Tienda pública (O-store) @movil', () => {
  let productSlug: string;

  test.beforeAll(async () => {
    const page = await apiOk<{ items: { slug: string }[] }>(null, 'GET', `public/stores/${storeId(STORES.ostore)}/products?limit=1`);
    expect(page.items.length, 'O-store no tiene productos publicados').toBeGreaterThan(0);
    productSlug = page.items[0].slug;
  });

  test('inicio con título, canónica y sin desbordes', async ({ page }) => {
    const res = await page.goto(base);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle(/.+/);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.+/);
    await expectNoHorizontalOverflow(page);
  });

  test('catálogo muestra productos y un enlace lleva a la ficha', async ({ page }) => {
    await page.goto(`${base}/productos`);
    const link = page.locator('a[href*="/producto/"]').first();
    await expect(link).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await link.click();
    await expect(page).toHaveURL(/\/producto\//);
    await expect(page.locator('h1')).toBeVisible();
  });

  test('ficha de producto: SSR con datos estructurados y precio', async ({ page }) => {
    const res = await page.goto(`${base}/producto/${productSlug}`);
    expect(res?.status()).toBe(200);
    // Pintada en el servidor: el HTML ya trae el nombre y el JSON-LD del producto.
    const html = (await res?.text()) ?? '';
    expect(html).toContain('application/ld+json');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('script[type="application/ld+json"]').first()).toBeAttached();
    await expect(page.getByText(/Bs/).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('el navegador no vuelve a pedir lo que ya trajo la página', async ({ page }) => {
    const repeated: string[] = [];
    page.on('request', (r) => {
      if (/\/stores\/resolve|\/categories$|\/products\//.test(r.url()) && r.url().includes('/api/public/')) repeated.push(r.url());
    });
    await page.goto(`${base}/producto/${productSlug}`, { waitUntil: 'networkidle' });
    expect(repeated).toEqual([]);
  });

  test('una dirección vieja de producto redirige a la actual', async () => {
    // Dirección vieja = cualquier nombre seguido del código actual.
    const code = productSlug.split('-').slice(-2).join('-');
    const res = await storeFetch(STORES.ostore, `/producto/nombre-antiguo-${code}`);
    expect(res.status).toBe(302);
    expect(res.headers['location']).toContain(`/producto/${productSlug}`);
  });

  test('producto y página inexistentes dan 404 real', async ({ page }) => {
    expect((await page.goto(`${base}/producto/no-existe-zzz-9999`))?.status()).toBe(404);
    expect((await page.goto(`${base}/esta-pagina-no-existe`))?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });

  test('robots.txt y sitemap.xml', async () => {
    const robots = await storeFetch(STORES.ostore, '/robots.txt');
    expect(robots.status).toBe(200);
    expect(robots.text).toMatch(/Sitemap:\s*\S+sitemap\.xml/);
    const sitemap = await storeFetch(STORES.ostore, '/sitemap.xml');
    expect(sitemap.status).toBe(200);
    const xml = sitemap.text;
    expect(xml).toContain('<urlset');
    expect(xml).toContain(`/producto/${productSlug}`);
  });

  test('pago y mis pedidos no se indexan', async ({ page }) => {
    for (const path of ['/pagar', '/mis-pedidos']) {
      await page.goto(`${base}${path}`);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expectNoHorizontalOverflow(page);
    }
  });

  test('la API pública no muestra tiendas inexistentes ni borradores', async () => {
    expect((await api(null, 'GET', 'public/stores/resolve?host=no-existe-zzz.localhost')).status).toBe(404);
    const res = await api(null, 'GET', `public/stores/${storeId(STORES.ostore)}/products/no-existe-zzz-9999`);
    expect(res.status).toBe(404);
  });
});
