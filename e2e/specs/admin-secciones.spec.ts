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
  'productos',
  'productos/nuevo',
  'categorias',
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
