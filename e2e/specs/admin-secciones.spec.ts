import { STORES, env } from '../support/env';
import { expect, expectNoHorizontalOverflow, signInAdmin, test } from '../support/fixtures';
import { storeId } from '../support/state';

/**
 * Recorre cada sección del admin como dueño de la tienda de prueba: debe abrir sin errores
 * de consola, con su título y sin desbordarse. Solo lectura.
 */
const SECTIONS = [
  'inicio',
  'reportes',
  'gastos',
  'productos',
  'productos/nuevo',
  'productos/importar',
  'categorias',
  'promociones',
  'promociones/nueva',
  'pedidos',
  'pedidos/nuevo',
  'vender',
  'inventario',
  'inventario/compras',
  'inventario/compras/nueva',
  'entregas',
  'pagos',
  'clientes',
  'apariencia',
  'ajustes',
];

test.describe('Secciones del admin @movil', () => {
  for (const section of SECTIONS) {
    test(`abre ${section}`, async ({ page }) => {
      await signInAdmin(page, 'ownerPrueba');
      const url = `${env.adminUrl}/tienda/${storeId(STORES.prueba)}/${section}`;
      await page.goto(url);
      await expect(page).toHaveURL(url);
      await expect(page.locator('h1').first()).toBeVisible();
      // Ninguna sección debe quedarse en «pendiente» ni mostrar un error de carga.
      await expect(page.getByText(/no se pudo cargar|algo salió mal/i)).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
    });
  }

  test('en una encomienda pide quién recoge, no una dirección', async ({ page }) => {
    // La forma de entrega es simulada y nada llega a guardarse: no depende de los datos de la tienda.
    const method = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Encomienda simulada',
      type: 'delivery',
      price: 10,
      freeFrom: null,
      pickupAddress: null,
      instructions: null,
      asksCity: true,
      asksCarrier: true,
      active: true,
      zones: [],
    };
    await page.route('**/delivery-methods', (route) => route.fulfill({ json: [method] }));
    await page.route('**/api/stores/*/orders', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.prueba)}/pedidos/nuevo`);
    await page.getByRole('radio', { name: /Encomienda simulada/ }).check();
    await page.locator('header').getByRole('button', { name: /Registrar|Guardar/ }).click();
    // Junto a los demás errores, en el mismo intento.
    await expect(page.getByText('Escribe el nombre del cliente')).toBeVisible();
    await expect(page.getByText('Escribe quién recoge la encomienda')).toBeVisible();
    await expect(page.getByText(/Escribe la dirección/)).toHaveCount(0);
  });

  test('reportes descarga un CSV para Excel', async ({ page }) => {
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.prueba)}/reportes`);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /CSV|Descargar/i }).first().click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
    const text = await readDownload(await file.path());
    expect(text.charCodeAt(0), 'el CSV debe empezar con BOM para Excel').toBe(0xfeff);
    expect(text).toContain(';');
  });
});

async function readDownload(path: string): Promise<string> {
  const { readFile } = await import('node:fs/promises');
  return readFile(path, 'utf8');
}
