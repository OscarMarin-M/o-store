import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { STORES, env, storeFetch } from '../support/env';
import { RUN, api, apiOk, expect, signInAdmin, test } from '../support/fixtures';
import { fakeQrPng } from '../support/fake-qr';
import { storeId } from '../support/state';

/**
 * Flujo completo de venta en la tienda «prueba»: un invitado compra, guarda el pedido en
 * «Mis pedidos», el dueño lo cobra y lo entrega; otro pedido se cancela y devuelve el stock.
 *
 * ESCRIBE en Supabase (tienda prueba): crea un producto «E2E…» con una foto (se archiva al final), una forma
 * de entrega «E2E Recojo» (se reutiliza), dos pedidos (los pedidos no se borran) y, si la tienda
 * no tiene QR de pago, le pone uno ficticio (se queda: «prueba» no cobra de verdad).
 */
const PRICE = 100;
const WAS = 150;
const STOCK = 3;
const METHOD = 'E2E Recojo';
const CUSTOMER = `Cliente ${RUN}`;
const PHOTO = join(__dirname, '../../tools/demo/poleras/altiplano-negro.png');

interface Product {
  id: string;
  slug: string;
  stock: number;
}
interface Order {
  id: string;
  number: number;
  status: string;
  version: number;
}

test.describe.serial('Compra de punta a punta (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en Supabase: ejecútalo con E2E_ESCRIBIR=1');

  const shop = env.storeUrl(STORES.prueba);
  let store: string;
  let product: Product;
  let methodId: string;
  let token: string;
  let orderNumber: number;
  let photo: string;

  test.beforeAll(async () => {
    store = storeId(STORES.prueba);
    methodId = await ensurePickupMethod(store);
    await ensureFakeQr(store);
    photo = await uploadPhoto(store);
    product = await apiOk<Product>('ownerPrueba', 'POST', `stores/${store}/products`, {
      name: `Polera ${RUN}`,
      description: 'Producto creado por las pruebas automatizadas; se archiva al terminar.',
      price: PRICE,
      compareAtPrice: WAS,
      stock: STOCK,
      status: 'active',
      images: [photo],
    });
  });

  test.afterAll(async () => {
    if (product) await api('ownerPrueba', 'PUT', `stores/${store}/products/${product.id}/status`, { status: 'archived' });
  });

  test('la foto subida se guarda intacta y la tienda descarga una versión pequeña', async ({ page }) => {
    await page.goto(`${shop}/productos`);
    const card = page.locator(`a[href*="/producto/${product.slug}"] img.cover`).first();
    await card.scrollIntoViewIfNeeded();
    // Cargada de verdad, y no el original.
    await expect.poll(() => card.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
    expect(await card.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/-r1\.(640|1200)\.webp$/);

    const original = await card.getAttribute('src');
    expect(original).toContain(photo);
    const stored = Buffer.from(await (await fetch(original ?? '')).arrayBuffer());
    expect(stored.equals(readFileSync(PHOTO)), 'el taller recibe el archivo original').toBe(true);
  });

  test('la ficha muestra la oferta y el catálogo la filtra', async ({ page }) => {
    await page.goto(`${shop}/producto/${product.slug}`);
    await expect(page.locator('h1')).toHaveText(`Polera ${RUN}`);
    await expect(page.locator('s.was')).toBeVisible();
    await expect(page.getByText(/Ahorras .*33 %/)).toBeVisible();

    await page.goto(`${shop}/productos?oferta=si`);
    await expect(page.locator(`a[href*="/producto/${product.slug}"]`).first()).toBeVisible();
  });

  test('un invitado compra desde la tienda', async ({ page }) => {
    await page.goto(`${shop}/producto/${product.slug}`);
    // La página llega pintada del servidor: hasta que Angular la hidrata, el botón no responde.
    // Se reintenta el clic hasta que el carrito se abre con el producto.
    const cart = page.getByRole('dialog', { name: 'Tu carrito' });
    await expect(async () => {
      await page.getByRole('button', { name: /Añadir al carrito/ }).first().click();
      await expect(cart.getByText(`Polera ${RUN}`).first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });

    await page.goto(`${shop}/pagar`);
    await page.locator('#name').fill(CUSTOMER);
    await page.locator('#phone').fill('71234567');
    await page.locator('label.method', { hasText: METHOD }).click();
    await page.getByRole('button', { name: /Hacer pedido/ }).click();

    await expect(page).toHaveURL(/\/pedido\/[^/]+$/);
    token = page.url().split('/pedido/')[1];
    await expect(page.locator('h1')).toHaveText('¡Gracias, Cliente!');

    const order = await findOrder(store, CUSTOMER);
    orderNumber = order.number;
    expect(order.status).toBe('pending_payment');
    expect(await stockOf(store, product.id), 'el pedido descuenta stock').toBe(STOCK - 1);
  });

  test('«Mis pedidos» recuerda el pedido en este navegador', async ({ page }) => {
    // Abrir el enlace privado lo guarda; luego la lista lo muestra.
    await page.goto(`${shop}/pedido/${token}`);
    await expect(page.locator('h1')).toBeVisible();
    // Lo guarda en localStorage tras hidratar: esperar a que esté antes de salir de la página.
    await expect.poll(() => page.evaluate(() => JSON.stringify({ ...localStorage }))).toContain(token);
    await page.goto(`${shop}/mis-pedidos`);
    await expect(page.locator(`a[href*="/pedido/${token}"]`)).toBeVisible();
  });

  test('un comprobante que nunca se subió no cuenta, y los diseños en pausa no se suben', async () => {
    const order = `public/stores/${store}/orders/${token}`;
    // La API da el enlace de subida, pero no se sube nada: Storage debe decir que no existe.
    const upload = await apiOk<{ path: string }>(null, 'POST', `${order}/proof-upload`, { extension: 'png' });
    const res = await api<{ fields?: Record<string, string> }>(null, 'POST', `${order}/proof`, { path: upload.path, reference: `NO${PAYMENT_REFERENCE}` });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.fields?.['path']).toContain('No encontramos el archivo');
    expect((await apiOk<{ proof: unknown }>(null, 'GET', order)).proof).toBeNull();
    expect((await api(null, 'POST', `public/stores/${store}/design-upload`, { extension: 'png' })).status).toBe(404);
  });

  test('el pedido muestra el QR y el cliente sube su comprobante', async ({ page }) => {
    await page.goto(`${shop}/pedido/${token}`);
    const qr = page.getByRole('img', { name: 'QR para pagar el pedido' });
    await expect(qr).toBeVisible();
    await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth), 'la imagen del QR carga').toBeGreaterThan(0);
    const input = page.locator('input[type="file"]');
    // Igual que el carrito: el campo responde solo después de hidratar.
    await page.waitForLoadState('networkidle');
    // Sin n.º de transacción no se puede subir: es lo que la tienda busca en su banco.
    await expect(input).toBeDisabled();
    await page.getByLabel('N.º de transacción', { exact: true }).fill(PAYMENT_REFERENCE);
    await expect(input).toBeEnabled();
    // Bytes propios en cada pasada: el mismo archivo no sirve como comprobante de dos pedidos.
    await input.setInputFiles({ name: 'comprobante.png', mimeType: 'image/png', buffer: Buffer.concat([PNG_1PX, Buffer.from(PAYMENT_REFERENCE)]) });
    await expect(page.getByText('Comprobante enviado')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`N.º de transacción ${PAYMENT_REFERENCE}`)).toBeVisible();
  });

  test('el admin ve el comprobante en la lista y en el pedido', async ({ page }) => {
    const order = await findOrder(store, CUSTOMER);
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${store}/pedidos?vista=all`);
    const row = page.locator('a, tr', { hasText: CUSTOMER }).first();
    await expect(row).toContainText('Comprobante');
    await page.goto(`${env.adminUrl}/tienda/${store}/pedidos/${order.id}`);
    await expect(page.getByRole('button', { name: 'Confirmar pago' })).toBeVisible();
  });

  test('el dueño cobra y entrega el pedido desde el admin', async ({ page }) => {
    const order = await findOrder(store, CUSTOMER);
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${store}/pedidos/${order.id}`);
    await expect(page.locator('h1')).toContainText(String(orderNumber));

    await advance(page, 'Marcar como pagado', async (panel) => {
      await panel.getByRole('button', { name: 'QR', exact: true }).click();
      await expect(panel.getByRole('textbox', { name: /^N\.º de transacción/ })).toHaveValue(PAYMENT_REFERENCE);
      await panel.getByRole('checkbox', { name: /Vi el pago en mi cuenta del banco/ }).check();
    });
    await expect.poll(() => statusOf(store, order.id)).toBe('paid');

    await advance(page, 'Marcar listo para recoger');
    await expect.poll(() => statusOf(store, order.id)).toBe('ready_for_pickup');

    await advance(page, 'Marcar como entregado');
    await expect.poll(() => statusOf(store, order.id)).toBe('delivered');
  });

  test('el cliente ve su pedido entregado', async ({ page }) => {
    await page.goto(`${shop}/pedido/${token}`);
    await expect(page.locator('h1')).toHaveText('Entregado');
  });

  test('las ventas del día incluyen el pedido', async () => {
    const home = await apiOk<{ sales: unknown }>('ownerPrueba', 'GET', `stores/${store}/home`);
    expect(home.sales).not.toBeNull();
    // Hoy en La Paz (las ventas se cuentan el día del pago en esa zona).
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
    const csv = await api<string>('ownerPrueba', 'GET', `stores/${store}/reports/sales.csv?from=${today}&to=${today}`);
    expect(csv.status).toBe(200);
    expect(String(csv.body)).toContain(String(PRICE));
  });

  test('reintentar una compra no la duplica, y cancelar un pedido devuelve el stock', async ({ page }) => {
    const before = await stockOf(store, product.id);
    const purchase = {
      attemptKey: randomBytes(24).toString('base64url'),
      customerName: `${CUSTOMER} cancela`,
      customerPhone: '71234567',
      deliveryMethodId: methodId,
      items: [{ productId: product.id, quantity: 1 }],
    };
    const checkout = `public/stores/${store}/checkout`;
    expect((await api(null, 'POST', checkout, { ...purchase, items: [{ productId: product.id, quantity: 11 }] })).status, 'más de 10').toBe(400);
    const created = await apiOk<{ accessToken: string; order: { number: number } }>(null, 'POST', checkout, purchase);
    const again = await apiOk<{ accessToken: string; order: { number: number } }>(null, 'POST', checkout, purchase);
    expect(created.accessToken).toBeTruthy();
    expect(again.accessToken).toBe(created.accessToken);
    expect(again.order.number).toBe(created.order.number);
    expect(await stockOf(store, product.id), 'el reintento no descuenta otra vez').toBe(before - 1);

    const order = await findOrder(store, `${CUSTOMER} cancela`);
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${store}/pedidos/${order.id}`);
    await page.getByRole('button', { name: 'Más cambios' }).click();
    await page.getByRole('menuitem', { name: /Cancelar/ }).click();
    const panel = page.locator('.action-panel');
    await panel.locator('input').last().fill('Prueba automatizada');
    await panel.getByRole('button', { name: /Cancelar/ }).last().click();

    await expect.poll(() => statusOf(store, order.id)).toBe('cancelled');
    expect(await stockOf(store, product.id), 'el stock vuelve al cancelar').toBe(before);
  });

  test('un producto archivado desaparece de la tienda', async () => {
    await apiOk('ownerPrueba', 'PUT', `stores/${store}/products/${product.id}/status`, { status: 'archived' });
    expect((await storeFetch(STORES.prueba, `/producto/${product.slug}`)).status).toBe(404);
  });
});

/** Pulsa el siguiente paso; si abre su panel, lo completa y confirma. Cierra el aviso de WhatsApp. */
async function advance(page: Page, label: string, fill?: (panel: ReturnType<Page['locator']>) => Promise<void>): Promise<void> {
  await page.locator('header').getByRole('button', { name: label }).click();
  const panel = page.locator('.action-panel');
  // Algunos pasos abren un panel (pago, entrega, cancelación); otros cambian el estado directamente.
  const opened = await panel.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false);
  if (opened) {
    await fill?.(panel);
    await panel.getByRole('button', { name: label }).click();
  }
  const later = page.getByRole('button', { name: 'Ahora no' });
  await later.click({ timeout: 10_000 }).catch(() => undefined);
}

/** Sube una foto como lo hace el admin: URL firmada, PUT y esperar sus versiones pequeñas. */
async function uploadPhoto(store: string): Promise<string> {
  const target = await apiOk<{ path: string; signedUrl: string }>('ownerPrueba', 'POST', `stores/${store}/products/image-upload`, { extension: 'png' });
  const put = await fetch(target.signedUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(readFileSync(PHOTO)) });
  expect(put.ok, 'Storage acepta la foto').toBe(true);
  return (await apiOk<{ path: string }>('ownerPrueba', 'POST', `stores/${store}/products/image-ready`, { path: target.path })).path;
}

/** Si la tienda no tiene QR de pago, sube uno ficticio como lo haría el admin (URL firmada + PUT). */
async function ensureFakeQr(store: string): Promise<void> {
  const current = await apiOk<{ qrPath: string | null }>('ownerPrueba', 'GET', `stores/${store}/payments`);
  if (current.qrPath) return;
  const target = await apiOk<{ path: string; signedUrl: string }>('ownerPrueba', 'POST', `stores/${store}/payments/qr-upload`, {
    extension: 'png',
  });
  const put = await fetch(target.signedUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(fakeQrPng()) });
  expect(put.ok, `subida del QR: ${put.status}`).toBe(true);
  await apiOk('ownerPrueba', 'PUT', `stores/${store}/payments`, {
    qrPath: target.path,
    instructions: 'QR ficticio de las pruebas automatizadas (E2E). No pagar.',
  });
}

async function ensurePickupMethod(store: string): Promise<string> {
  const methods = await apiOk<{ id: string; name: string; active: boolean }[]>('ownerPrueba', 'GET', `stores/${store}/delivery-methods`);
  const found = methods.find((m) => m.name === METHOD);
  if (found?.active) return found.id;
  const body = { name: METHOD, type: 'pickup', pickupAddress: 'Dirección de prueba (E2E)', price: 0, active: true };
  if (found) return (await apiOk<{ id: string }>('ownerPrueba', 'PUT', `stores/${store}/delivery-methods/${found.id}`, body)).id;
  return (await apiOk<{ id: string }>('ownerPrueba', 'POST', `stores/${store}/delivery-methods`, body)).id;
}

async function findOrder(store: string, customer: string): Promise<Order> {
  const page = await apiOk<{ items: (Order & { customerName: string })[] }>(
    'ownerPrueba',
    'GET',
    `stores/${store}/orders?view=all&q=${encodeURIComponent(customer)}`,
  );
  const order = page.items.find((o) => o.customerName === customer);
  if (!order) throw new Error(`No se encontró el pedido de ${customer}`);
  return order;
}

async function statusOf(store: string, orderId: string): Promise<string> {
  return (await apiOk<Order>('ownerPrueba', 'GET', `stores/${store}/orders/${orderId}`)).status;
}

async function stockOf(store: string, productId: string): Promise<number> {
  return (await apiOk<Product>('ownerPrueba', 'GET', `stores/${store}/products/${productId}`)).stock;
}

/** N.º de transacción único: el mismo no puede repetirse en otro pedido de la tienda. */
const PAYMENT_REFERENCE = `E2E${Date.now()}`;

/** PNG de 1×1 px, como comprobante de mentira. */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
