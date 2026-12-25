import { env } from '../support/env';
import { RUN, expect, expectNoHorizontalOverflow, test } from '../support/fixtures';
import { archive, buy, moveOrder, newProduct, openAdmin, owner, shot, stockOf, type TestOrder, type TestProduct } from '../support/shop';

/**
 * Cambios y devoluciones de un pedido entregado. ESCRIBE en la tienda prueba: dos productos
 * (se archivan), un pedido y dos cambios.
 */
test.describe.serial('Cambios y devoluciones (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  let taza: TestProduct;
  let termo: TestProduct;
  let order: TestOrder;

  test.beforeAll(async () => {
    taza = await newProduct('Taza cambio', { price: 60, stock: 10 });
    termo = await newProduct('Termo cambio', { price: 90, stock: 5 });
    order = await buy('Carla Cambio', [{ productId: taza.id, quantity: 2 }]);
  });
  test.afterAll(() => archive(taza, termo));

  test('antes de entregar no hay cambios', async ({ page }) => {
    await openAdmin(page, `pedidos/${order.id}/cambio`);
    await expect(page.getByText('Este pedido todavía no se entregó')).toBeVisible();
    order = await moveOrder(order.id, 'paid', 'ready_for_pickup', 'delivered');
    await page.goto(page.url().replace('/cambio', ''));
    await page.getByRole('link', { name: 'Cambio o devolución' }).click();
    await expect(page.locator('h1')).toHaveText('Cambio o devolución');
  });

  test('cambia una taza por un termo: el resumen calcula la diferencia y el stock se mueve', async ({ page }) => {
    await openAdmin(page, `pedidos/${order.id}/cambio`);
    await page.getByRole('checkbox', { name: new RegExp(taza.name) }).check();
    await page.getByPlaceholder('Buscar por nombre o código').fill(termo.code);
    await page.getByRole('list', { name: 'Productos encontrados' }).getByRole('button', { name: new RegExp(termo.name) }).click();

    const receipt = page.getByRole('complementary', { name: 'Resumen' });
    await expect(receipt).toContainText(/Te paga\s*Bs\s?30,00/);
    await expect(receipt).toContainText(`${taza.name}+1`);
    await expect(receipt).toContainText(`${termo.name}−1`);
    // Falta decir cómo paga: el error sale junto a la pregunta.
    await receipt.getByRole('button', { name: 'Registrar cambio' }).click();
    await expect(page.getByText('Elige cómo te paga la diferencia')).toBeVisible();
    await page.getByRole('button', { name: 'QR', exact: true }).click();
    await page.getByLabel('Nota').fill('Quería algo más grande');
    await shot(page, 'cambio');
    await receipt.getByRole('button', { name: 'Registrar cambio' }).click();

    await expect(page).toHaveURL(new RegExp(`pedidos/${order.id}$`));
    await expect(page.getByText(/El cliente pagó Bs\s?30,00 en QR/)).toBeVisible();
    await shot(page, 'cambio-pedido');
    expect([await stockOf(taza.id), await stockOf(termo.id)]).toEqual([9, 4]);
  });

  test('devuelve la otra, dañada: se le devuelve el dinero y no vuelve al stock', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdmin(page, `pedidos/${order.id}/cambio`);
    // Lo que se llevó en el cambio también se puede devolver.
    await expect(page.getByRole('checkbox', { name: new RegExp(termo.name) })).toBeVisible();
    await page.getByRole('checkbox', { name: new RegExp(taza.name) }).check();
    await page.getByRole('button', { name: 'Está dañada' }).click();
    await expect(page.getByText('¿Cómo le devuelves la diferencia?')).toBeVisible();
    await page.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Resumen' })).toContainText(/Le devuelves\s*Bs\s?60,00/);
    await expectNoHorizontalOverflow(page);
    await shot(page, 'cambio-movil');
    await page.locator('header').getByRole('button', { name: 'Registrar cambio' }).click();
    await expect(page).toHaveURL(new RegExp(`pedidos/${order.id}$`));
    expect(await stockOf(taza.id)).toBe(9);
  });

  test('Reportes cuenta los dos cambios y el inventario los muestra', async ({ page }) => {
    await openAdmin(page, 'reportes');
    await expect(page.getByText(/Los ingresos incluyen \d+ cambios o devoluciones/)).toBeVisible();
    const report = await owner<{ totals: { returns: { count: number } } }>('GET', `reports/sales?from=${today()}&to=${today()}`);
    expect(report.totals.returns.count).toBeGreaterThanOrEqual(2);
    await openAdmin(page, 'inventario');
    await page.getByRole('button', { name: 'Cambios', exact: true }).click();
    await expect(page.getByRole('row', { name: new RegExp(`Termo cambio ${RUN}`) }).first()).toContainText('Cambio');
  });
});

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
