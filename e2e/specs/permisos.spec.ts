import { ACCOUNTS, STORES, env } from '../support/env';
import { api, expect, signInAdmin, test } from '../support/fixtures';
import { storeId } from '../support/state';

/**
 * Permisos por tienda y rol. Solo lectura: las peticiones que deben prohibirse llevan un cuerpo
 * vacío, así que aunque el permiso fallara, la validación las rechazaría sin escribir nada.
 */
test.describe('Permisos en la API', () => {
  test('sin sesión no se entra a nada privado', async () => {
    expect((await api(null, 'GET', 'stores')).status).toBe(401);
    expect((await api(null, 'GET', `stores/${storeId(STORES.prueba)}/orders`)).status).toBe(401);
  });

  test('cada cuenta solo ve sus tiendas', async () => {
    const own = await api<{ slug: string }[]>('ownerPrueba', 'GET', 'stores');
    expect(own.status).toBe(200);
    expect(own.body.map((s) => s.slug)).toEqual([STORES.prueba]);

    const staff = await api<{ slug: string }[]>('staffTcg', 'GET', 'stores');
    expect(staff.body.map((s) => s.slug)).toEqual([STORES.tcg]);
  });

  test('un dueño no toca otra tienda', async () => {
    const tcg = storeId(STORES.tcg);
    for (const [method, path] of [
      ['GET', `stores/${tcg}/products`],
      ['GET', `stores/${tcg}/orders`],
      ['GET', `stores/${tcg}/customers`],
      ['GET', `stores/${tcg}/reports/sales`],
      ['POST', `stores/${tcg}/products`],
      ['PATCH', `stores/${tcg}/settings`],
    ] as const) {
      const res = await api('ownerPrueba', method, path, method === 'GET' ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  test('solo el super_admin cambia nombre, módulos, opciones y dominios', async () => {
    const prueba = storeId(STORES.prueba);
    for (const [method, path] of [
      ['POST', 'stores'],
      ['PUT', `stores/${prueba}/enabled`],
      ['PUT', `stores/${prueba}/modules`],
      ['PUT', `stores/${prueba}/features`],
      ['POST', `stores/${prueba}/domains`],
    ] as const) {
      const res = await api('ownerPrueba', method, path, {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  test('el personal trabaja el día a día pero no ve dinero ni ajustes', async () => {
    const tcg = storeId(STORES.tcg);
    expect((await api('staffTcg', 'GET', `stores/${tcg}/products`)).status).toBe(200);
    expect((await api('staffTcg', 'GET', `stores/${tcg}/orders`)).status).toBe(200);
    expect((await api('staffTcg', 'GET', `stores/${tcg}/customers`)).status).toBe(200);

    const home = await api<{ sales: unknown }>('staffTcg', 'GET', `stores/${tcg}/home`);
    expect(home.status).toBe(200);
    expect(home.body.sales, 'el personal no debe ver ventas').toBeNull();

    for (const [method, path] of [
      ['GET', `stores/${tcg}/reports/sales`],
      ['GET', `stores/${tcg}/reports/sales.csv`],
      ['GET', `stores/${tcg}/payments`],
      ['PATCH', `stores/${tcg}/settings`],
      ['POST', `stores/${tcg}/customers`],
      ['PATCH', `stores/${tcg}`],
    ] as const) {
      const res = await api('staffTcg', method, path, method === 'GET' ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  test('el dueño sí ve las ventas', async () => {
    const home = await api<{ sales: unknown }>('ownerTcg', 'GET', `stores/${storeId(STORES.tcg)}/home`);
    expect(home.status).toBe(200);
    expect(home.body.sales).not.toBeNull();
  });
});

test.describe('Permisos en el admin @movil', () => {
  test('el personal no ve Reportes, Clientes ni Ajustes en el menú', async ({ page }) => {
    await signInAdmin(page, 'staffTcg');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.tcg)}/inicio`);
    await openMenuIfMobile(page);
    const nav = page.getByRole('navigation', { name: /menú|secciones/i }).or(page.locator('nav')).first();
    await expect(nav.getByRole('link', { name: 'Pedidos' })).toBeVisible();
    for (const hidden of ['Reportes', 'Clientes', 'Ajustes', 'Pagos', 'Logo y colores']) {
      await expect(nav.getByRole('link', { name: hidden })).toHaveCount(0);
    }
  });

  test('el personal que abre Reportes por la URL vuelve a Inicio', async ({ page }) => {
    await signInAdmin(page, 'staffTcg');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.tcg)}/reportes`);
    await expect(page).not.toHaveURL(/reportes/);
  });

  test('un dueño que abre otra tienda por la URL vuelve a la suya', async ({ page }) => {
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.tcg)}/inicio`);
    await expect(page).toHaveURL(new RegExp(`/tienda/${storeId(STORES.prueba)}`));
  });

  test('un dueño no ve Plataforma ni Dominios', async ({ page }) => {
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.prueba)}/inicio`);
    await openMenuIfMobile(page);
    await expect(page.getByRole('link', { name: /Plataforma|Tiendas/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Dominios' })).toHaveCount(0);
    await page.goto(`${env.adminUrl}/plataforma/tiendas`);
    await expect(page).not.toHaveURL(/plataforma/);
  });

  test('el super_admin ve Plataforma', async ({ page }) => {
    test.skip(!ACCOUNTS.superAdmin, 'Define E2E_SUPER_ADMIN en .env para probarlo');
    await signInAdmin(page, 'superAdmin');
    await page.goto(`${env.adminUrl}/plataforma/tiendas`);
    await expect(page).toHaveURL(/plataforma\/tiendas/);
    await expect(page.getByText('Tienda Prueba').first()).toBeVisible();
  });
});

/** En móvil el menú es un panel: se abre con el botón de la cabecera. */
async function openMenuIfMobile(page: import('@playwright/test').Page): Promise<void> {
  // Esperar a que la página termine de pintarse antes de decidir si hay botón de menú.
  await expect(page.locator('h1').first()).toBeVisible();
  const button = page.getByRole('button', { name: /menú/i }).first();
  if (await button.isVisible().catch(() => false)) await button.click();
}
