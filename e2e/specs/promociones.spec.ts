import type { Page } from '@playwright/test';
import { STORES, env } from '../support/env';
import { RUN, expect, expectNoHorizontalOverflow, scrollTo, test } from '../support/fixtures';
import { archive, newProduct, openAdmin, owner, pickupMethod, shot, type TestProduct } from '../support/shop';

/**
 * Promociones de principio a fin: el dueño las crea, el carrito las descuenta y el pedido las
 * recuerda. ESCRIBE en la tienda prueba: dos productos (se archivan), dos promociones (se
 * borran), un pedido y una venta.
 */
test.describe.serial('Promociones (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  let polera: TestProduct;
  let sudadera: TestProduct;
  const two = `2 poleras E2E por Bs 180 ${RUN}`;
  const combo = `Combo E2E por Bs 250 ${RUN}`;

  test.beforeAll(async () => {
    [polera, sudadera] = await Promise.all([newProduct('Polera promo', { price: 100, stock: 20 }), newProduct('Sudadera promo', { price: 200, stock: 20 }), pickupMethod()]);
  });
  test.afterAll(async () => {
    const mine = (await owner<{ id: string; name: string }[]>('GET', 'promotions')).filter((p) => p.name.endsWith(RUN));
    for (const p of mine) await owner('DELETE', `promotions/${p.id}`).catch(() => undefined);
    await archive(polera, sudadera);
  });

  const pick = async (page: Page, label: string, product: TestProduct) => {
    await page.getByLabel(label, { exact: true }).fill(product.code);
    await page.getByRole('list', { name: 'Encontrados' }).getByRole('button', { name: new RegExp(product.name) }).click();
  };

  test('el dueño crea «2 por Bs 180» y ve cuánto ahorra el cliente', async ({ page }) => {
    await openAdmin(page, 'promociones/nueva');
    const summary = page.getByRole('complementary', { name: 'Resumen' });
    await summary.getByRole('button', { name: 'Crear promoción' }).click();
    await expect(page.getByText('Elige al menos una categoría o un producto')).toBeVisible();
    await expect(page.getByText('Escribe el precio')).toBeVisible();

    await pick(page, 'Qué entra', polera);
    await page.getByLabel('Precio', { exact: true }).fill('210');
    await expect(summary).toContainText('Suelto ya cuesta eso o menos');
    await page.getByLabel('Precio', { exact: true }).fill('180');
    await expect(summary).toContainText(/Ahorra\s*Bs\s?20,00/);
    await page.getByRole('textbox', { name: /^Nombre/ }).fill(two);
    await shot(page, 'promocion-nueva');
    await summary.getByRole('button', { name: 'Crear promoción' }).click();
    await expect(page.getByRole('row', { name: new RegExp(two) })).toContainText('Activa');
  });

  test('y un combo de dos piezas', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdmin(page, 'promociones/nueva');
    await page.getByRole('radio', { name: /Combo/ }).check();
    await pick(page, 'Qué entra en la pieza 1', polera);
    await pick(page, 'Qué entra en la pieza 2', sudadera);
    await page.getByLabel('Precio', { exact: true }).fill('250');
    await page.getByRole('textbox', { name: /^Nombre/ }).fill(combo);
    await expect(page.getByRole('complementary', { name: 'Resumen' })).toContainText(/Ahorra\s*Bs\s?50,00/);
    await expectNoHorizontalOverflow(page);
    await shot(page, 'promocion-combo-movil');
    await page.locator('header').getByRole('button', { name: 'Crear promoción' }).click();
    await expect(page.getByRole('link', { name: combo })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot(page, 'promociones');
  });

  test('el carrito avisa lo que falta, descuenta solo y el pedido lo recuerda', async ({ page }) => {
    const site = env.storeUrl(STORES.prueba);
    await page.goto(`${site}/producto/${polera.slug}`);
    await expect(page.getByText(two)).toBeVisible();
    await shot(page, 'promocion-ficha');
    await page.getByRole('button', { name: /Añadir al carrito/ }).first().click();
    const cart = page.getByRole('dialog', { name: 'Tu carrito' });
    await expect(cart.getByText(`Agrega 1 más: ${two}`)).toBeVisible();
    await shot(page, 'promocion-falta-una');
    await cart.getByRole('button', { name: 'Una más' }).click();
    await expect(cart).toContainText(/Total sin envío\s*Bs\s?180/);
    await shot(page, 'promocion-carrito');
    await cart.getByRole('button', { name: 'Ir a pagar' }).click();
    await page.getByLabel('Nombre y apellido').fill(`Paola Promo ${RUN}`);
    await page.getByLabel(/Celular|Teléfono/).first().fill('71234567');
    const method = page.getByRole('radio', { name: /E2E Recojo/ });
    if (await method.count()) await method.check();
    const buy = page.getByRole('button', { name: /Hacer pedido · Bs\s?180/ });
    await scrollTo(buy);
    await shot(page, 'promocion-pago');
    await buy.click();
    await expect(page).toHaveURL(/\/pedido\//);
    await expect(page.getByText(two)).toBeVisible();
  });

  test('en Vender se ofrece y se aplica con un clic', async ({ page }) => {
    await openAdmin(page, 'vender');
    for (const p of [polera, sudadera]) {
      await page.getByRole('searchbox').first().fill(p.code);
      await page.getByRole('searchbox').first().press('Enter');
      await expect(page.getByRole('group', { name: `Cantidad de ${p.name}` })).toBeVisible();
    }
    await expect(page.getByText(`Le toca «${combo}»`)).toBeVisible();
    await page.getByRole('button', { name: 'Aplicar' }).click();
    await expect(page.getByRole('textbox', { name: /^Descuento/ })).toHaveValue('50');
    await shot(page, 'promocion-vender');
    await page.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await page.getByRole('button', { name: /^Cobrar/ }).click();
    await expect(page.getByText(/Venta #?\d+ registrada/)).toBeVisible();
    await openAdmin(page, 'promociones');
    await expect(page.getByRole('row', { name: new RegExp(combo) })).toContainText(/1 pedido, −Bs\s?50,00/);
  });

  test('en pausa deja de descontar', async ({ page }) => {
    await openAdmin(page, 'promociones');
    await page.getByRole('switch', { name: `Activar ${two}` }).click();
    await expect(page.getByRole('row', { name: new RegExp(two) })).toContainText('En pausa');
    const quote = await owner<{ discount: number }>('POST', 'promotions/quote', { items: [{ productId: polera.id, quantity: 2 }] });
    expect(quote.discount).toBe(0);
  });
});
