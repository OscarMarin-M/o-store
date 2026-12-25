import { env } from '../support/env';
import { RUN, expect, expectNoHorizontalOverflow, test } from '../support/fixtures';
import { archive, buy, moveOrder, newProduct, openAdmin, orderById, shot, type TestOrder, type TestProduct } from '../support/shop';

/**
 * Rescatar un pedido sin pagar: el dueño lo ve en «Por vencer», le escribe al cliente por
 * WhatsApp y le da más tiempo. ESCRIBE en la tienda prueba: un producto y un pedido (se cancela).
 */
test.describe.serial('Pedidos por vencer (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  let product: TestProduct;
  let order: TestOrder;

  test.beforeAll(async () => {
    product = await newProduct('Taza por vencer');
    order = await buy('Ana Rescate', [{ productId: product.id, quantity: 2 }]);
  });
  test.afterAll(async () => {
    if (order) await moveOrder(order.id, 'cancelled');
    await archive(product);
  });

  test('recordar por WhatsApp abre el mensaje escrito y queda anotado', async ({ page, context }) => {
    await context.route(/wa\.me|whatsapp\.com/, (route) => route.fulfill({ body: 'WhatsApp' }));
    await openAdmin(page, 'pedidos');
    await page.getByRole('button', { name: 'Por vencer' }).click();
    await expect(page).toHaveURL(/vista=expiring/);
    const row = page.getByRole('row', { name: new RegExp(`Ana Rescate ${RUN}`) });
    await expect(row).toContainText(/23 h/);
    await shot(page, 'por-vencer');

    const chat = context.waitForEvent('page');
    await row.getByRole('link', { name: /por WhatsApp/ }).click();
    const text = new URL((await chat).url()).searchParams.get('text') ?? '';
    expect(text).toContain('Hola Ana, te escribimos de');
    expect(text).toContain('está apartado hasta');
    await expect(row).toContainText('Le escribiste el');
    expect((await orderById(order.id)).remindedAt).toBeTruthy();
  });

  test('dar 24 h más mueve el plazo, y se puede desde el propio pedido', async ({ page }) => {
    const before = Date.parse((await orderById(order.id)).expiresAt ?? '');
    await openAdmin(page, `pedidos/${order.id}`);
    await expect(page.getByText(/Si no se paga, se cancela solo/)).toBeVisible();
    await shot(page, 'por-vencer-pedido');
    await page.getByRole('button', { name: /Dar 24 horas más/ }).click();
    await expect.poll(async () => Date.parse((await orderById(order.id)).expiresAt ?? '')).toBeGreaterThan(before);
  });

  test('un pedido pagado ya no está por vencer', async ({ page }) => {
    await moveOrder(order.id, 'paid');
    await openAdmin(page, 'pedidos?vista=expiring');
    await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
    await expect(page.getByText(`Ana Rescate ${RUN}`)).toHaveCount(0);
    expect((await orderById(order.id)).expiresAt).toBeNull();
  });

  test('la lista cabe en un celular', async ({ page }) => {
    const other = await buy('Beto Rescate', [{ productId: product.id, quantity: 1 }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdmin(page, 'pedidos?vista=expiring');
    await expect(page.getByText(`Beto Rescate ${RUN}`)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'por-vencer-movil');
    await moveOrder(other.id, 'cancelled');
  });
});
