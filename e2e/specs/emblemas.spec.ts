import type { Page } from '@playwright/test';
import { STORES, env } from '../support/env';
import { expect, expectNoHorizontalOverflow, signInAdmin, test } from '../support/fixtures';
import { rgbPng } from '../support/png';
import { storeId } from '../support/state';

/**
 * Emblemas del admin: subir un PNG con fondo verde, que se le quite el fondo, guardarlo en la
 * biblioteca y crear un producto con él.
 *
 * NO escribe nada: la tienda «prueba» no tiene el módulo de ropa, así que se le añade solo en
 * el navegador y las llamadas que guardarían algo las responde la prueba.
 */
const SIZE = 1200;
/** Un aro naranja sobre croma: el centro es un hueco del color del fondo. */
const EMBLEM = rgbPng(SIZE, (x, y) => {
  const r = Math.hypot(x - SIZE / 2, y - SIZE / 2);
  return r < 450 && r > 200 ? [230, 110, 30] : [0, 255, 0];
});

interface Captured {
  saved: Record<string, unknown>[];
  products: Record<string, unknown>[];
  uploads: number;
}

async function openEmblems(page: Page): Promise<Captured> {
  const store = storeId(STORES.prueba);
  const captured: Captured = { saved: [], products: [], uploads: 0 };
  const api = `**/api/stores/${store}`;
  await page.route('**/api/stores', async (route) => {
    const response = await route.fetch();
    const stores = (await response.json()) as { id: string; modules: string[] }[];
    await route.fulfill({ response, json: stores.map((s) => (s.id === store ? { ...s, modules: ['apparel'] } : s)) });
  });
  await page.route(`${api}/apparel/emblems/status`, (route) => route.fulfill({ json: { generator: false } }));
  await page.route(`${api}/apparel/size-guides**`, (route) => route.fulfill({ json: [] }));
  await page.route(`${api}/apparel/emblem-library`, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    const input = route.request().postDataJSON() as Record<string, unknown>;
    captured.saved.push(input);
    await route.fulfill({ json: { ...input, id: 'emblema-1', imageUrl: 'data:,', createdAt: new Date().toISOString() } });
  });
  await page.route(`${api}/products/image-upload`, (route) =>
    route.fulfill({ json: { path: `${store}/uploads/${++captured.uploads}.png`, signedUrl: `${env.adminUrl}/subida-de-prueba` } }),
  );
  await page.route('**/subida-de-prueba', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route(`${api}/products/image-ready`, (route) =>
    route.fulfill({ json: { path: (route.request().postDataJSON() as { path: string }).path.replace('uploads', 'products') } }),
  );
  await page.route(`${api}/products`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const input = route.request().postDataJSON() as Record<string, unknown>;
    captured.products.push(input);
    // Un 409 deja la pantalla donde está: lo que importa es lo que se iba a crear.
    await route.fulfill({ status: 409, json: { statusCode: 409, code: 'conflict', message: 'Respuesta de la prueba' } });
  });
  await signInAdmin(page, 'ownerPrueba');
  await page.goto(`${env.adminUrl}/tienda/${store}/emblemas`);
  await expect(page.locator('h1')).toHaveText('Emblemas');
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'aro-de-fuego.png', mimeType: 'image/png', buffer: EMBLEM });
  await expect(page.getByRole('button', { name: 'Usar el original' })).toBeVisible({ timeout: 20_000 });
  return captured;
}

/** Transparencia (0-255) del emblema de la tarjeta en un punto, de 0 a 1. */
async function alphaAt(page: Page, x: number, y: number): Promise<number> {
  return page.locator('article.card img.emblem').first().evaluate(
    async (img: HTMLImageElement, [px, py]) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0);
      return ctx?.getImageData(Math.floor(px * canvas.width), Math.floor(py * canvas.height), 1, 1).data[3] ?? -1;
    },
    [x, y],
  );
}

test.describe('Emblemas del admin @movil', () => {
  test('quita el fondo verde y los huecos, y permite volver al original', async ({ page }) => {
    await openEmblems(page);
    expect(await alphaAt(page, 0.02, 0.02), 'esquina: fondo quitado').toBe(0);
    expect(await alphaAt(page, 0.5, 0.5), 'centro del aro: hueco quitado').toBe(0);
    expect(await alphaAt(page, 0.5, 0.22), 'el dibujo se conserva').toBe(255);
    await page.getByRole('button', { name: 'Usar el original' }).click();
    await expect(page.getByRole('button', { name: 'Quitar el fondo' })).toBeVisible();
    expect(await alphaAt(page, 0.02, 0.02)).toBe(255);
    await expectNoHorizontalOverflow(page);
  });

  test('guarda el emblema en la biblioteca sin crear un producto', async ({ page }) => {
    const captured = await openEmblems(page);
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(page.getByText('guardado en tus emblemas')).toBeVisible();
    expect(captured.saved).toHaveLength(1);
    expect(captured.saved[0]).toMatchObject({ name: 'Aro de fuego', width: SIZE, height: SIZE });
    expect(captured.products).toHaveLength(0);
  });

  test('«Crear producto» prepara un borrador sin stock, con una foto por color y el emblema al final', async ({ page }) => {
    const captured = await openEmblems(page);
    await page.locator('article.card').getByRole('button', { name: 'Crear producto' }).click();
    await page.getByLabel('Nombre', { exact: true }).fill('Polera Aro de fuego');
    await page.getByRole('textbox', { name: 'Precio' }).fill('180');
    await page.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(page.getByText('Respuesta de la prueba')).toBeVisible({ timeout: 20_000 });
    const [product] = captured.products as {
      name: string;
      price: number;
      status: string;
      stock: number;
      madeToOrder: boolean;
      images: string[];
      imageValues: Record<string, string>;
      optionNames: string[];
      variants: { optionValues: string[]; stock: number }[];
    }[];
    expect(product).toMatchObject({ name: 'Polera Aro de fuego', price: 180, status: 'draft', stock: 0, madeToOrder: false, optionNames: ['Color', 'Talla'] });
    const colors = [...new Set(product.variants.map((v) => v.optionValues[0]))];
    expect(colors.length).toBeGreaterThan(0);
    expect(product.variants.every((v) => v.stock === 0)).toBe(true);
    // Por color, la prenda y el primer plano; el archivo del emblema va al final y sin color.
    expect(product.images).toHaveLength(colors.length * 2 + 1);
    expect(Object.keys(product.imageValues)).toHaveLength(colors.length * 2);
    expect(product.imageValues[product.images.at(-1) ?? '']).toBeUndefined();
  });
});
