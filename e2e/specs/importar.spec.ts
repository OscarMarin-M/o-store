import { readFile } from 'node:fs/promises';
import { env } from '../support/env';
import { RUN, expect, expectNoHorizontalOverflow, test } from '../support/fixtures';
import { archive, openAdmin, owner, shot, type TestProduct } from '../support/shop';

/** Importar productos desde una hoja. ESCRIBE en la tienda prueba: productos en borrador, que se archivan al terminar. */
test.describe.serial('Importar productos (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  /** Marca propia: `RUN` lo comparten las pruebas que corren a la vez, y limpiar por él archivaría sus productos. */
  const TAG = `Imp-${RUN}`;
  type Listed = TestProduct & { name: string; status: string; totalStock: number; categoryId: string | null };
  const find = async (text: string) => (await owner<{ items: Listed[] }>('GET', `products?q=${encodeURIComponent(text)}&pageSize=100`)).items;
  const kitsune = `Polera Kitsune ${TAG}`;
  const category = `Importada ${TAG}`;
  const csv = (rows: string[]) => ({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\r\n')) });

  test.afterAll(async () => {
    await archive(...(await find(TAG)));
    for (const c of (await owner<{ id: string; name: string }[]>('GET', 'categories')).filter((x) => x.name === category)) {
      await owner('DELETE', `categories/${c.id}`);
    }
  });

  test('la plantilla se descarga y sus ejemplos no se importan', async ({ page }) => {
    await openAdmin(page, 'productos');
    await page.getByRole('link', { name: 'Importar' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar plantilla' }).click()]);
    expect(download.suggestedFilename()).toBe('plantilla-productos.xlsx');
    const buffer = await readFile(await download.path());
    await page.locator('input[type=file]').setInputFiles({ name: 'plantilla.xlsx', mimeType: 'application/octet-stream', buffer });
    await expect(page.getByText('Solo están los ejemplos de la plantilla.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Importar \d/ }).last()).toBeDisabled();
  });

  test('enseña lo que entendió y los problemas antes de guardar, y luego guarda', async ({ page }) => {
    await openAdmin(page, 'productos/importar');
    const input = page.locator('input[type=file]');
    await input.setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0, 0]) });
    await expect(page.getByText('Ese archivo no es una hoja de cálculo.')).toBeVisible();

    // 58 productos bien (más de un lote), uno con dos tallas, y dos filas con problemas.
    const stickers = Array.from({ length: 57 }, (_, i) => `Sticker ${i} ${TAG};5;;;`);
    const file = csv([
      'Nombre;Precio;Stock;Talla;Categoría;Proveedor',
      `${kitsune};120,50;4;M;${category}`,
      `${kitsune};130;6;L;${category}`,
      `Sin precio ${TAG};;1;;`,
      `Raro ${TAG};diez;1;;`,
      ...stickers,
    ]);
    await input.setInputFiles(file);
    await expect(page.getByText('Fila 4')).toBeVisible();
    await expect(page.getByText('Falta el precio')).toBeVisible();
    await expect(page.getByText(/El precio «diez» no es un importe/)).toBeVisible();
    await expect(page.getByText(`Se creará la categoría ${category}.`)).toBeVisible();
    await expect(page.getByText('No usamos la columna Proveedor.')).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(kitsune) })).toContainText(/120,50 a .*130,00/);
    await shot(page, 'importar-revision');
    expect(await find(TAG)).toHaveLength(0);

    await page.getByRole('button', { name: 'Importar 58 productos' }).last().click();
    await expect(page.getByRole('heading', { name: 'Se importaron 58 productos' })).toBeVisible();
    await expect(page.getByText('Quedan 2 problemas por corregir')).toBeVisible();
    await shot(page, 'importar-hecho');
    await page.getByRole('link', { name: 'Ver borradores' }).click();
    await expect(page.getByRole('button', { name: 'Borradores' })).toHaveAttribute('aria-pressed', 'true');
    const [polera] = await find(kitsune);
    expect(polera).toMatchObject({ status: 'draft', totalStock: 10 });

    // El mismo archivo otra vez: no hay nada nuevo que guardar.
    await openAdmin(page, 'productos/importar');
    await page.locator('input[type=file]').setInputFiles(file);
    await expect(page.getByText('Todo lo de este archivo ya está en tu tienda.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Importar \d/ }).last()).toBeDisabled();
    expect(await find(kitsune)).toHaveLength(1);
  });

  test('dos importaciones a la vez guardan cada producto una sola vez', async () => {
    const products = Array.from({ length: 10 }, (_, i) => ({ row: i + 2, product: { name: `Doble ${i} ${TAG}`, price: 5 } }));
    const send = () => owner<{ results: { status: string }[] }>('POST', 'products/import', { dryRun: false, products });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.results[0].status, b.results[0].status].sort()).toEqual(['created', 'exists']);
    expect(await find(`Doble 3 ${TAG}`)).toHaveLength(1);
  });

  test('en el celular se pega desde Excel y cabe en 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openAdmin(page, 'productos/importar');
    await expect(page.getByRole('heading', { name: '¿Dónde está tu lista?' })).toBeVisible();
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    }, `Nombre\tPrecio\tStock\nTaza pegada ${TAG}\t45\t3\nTaza mala ${TAG}\t\t3\n`);
    await expect(page.getByRole('button', { name: 'Importar 1 producto' })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'importar-movil');
    await page.getByRole('button', { name: 'Importar 1 producto' }).click();
    await expect(page.getByRole('heading', { name: 'Se importó 1 producto' })).toBeVisible();
    await expect(page.getByText('Queda 1 problema por corregir')).toBeVisible();
  });
});
