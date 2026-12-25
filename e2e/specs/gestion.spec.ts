import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { STORES, env } from '../support/env';
import { RUN, api, apiOk, expect, scrollTo, signInAdmin, test } from '../support/fixtures';
import { rgbPng } from '../support/png';
import { storeId } from '../support/state';

/**
 * El día a día del dueño en la tienda «prueba», desde el admin: registrar la compra de un lote,
 * vender en el mostrador, anotar un pedido a mano, despachar una encomienda con su guía y ver
 * la ganancia del lote.
 *
 * ESCRIBE en Supabase (tienda prueba): crea un producto «Gorra E2E…» (se archiva al final), una
 * compra, tres pedidos (no se borran) y la forma de entrega «E2E Encomienda» (se reutiliza).
 */
const NAME = `Gorra ${RUN}`;
const PRICE = 100;
/** 10 gorras a Bs 30 + Bs 5 de estampado c/u + Bs 20 de transporte = Bs 370: Bs 37 cada una. */
const LOT = { units: 10, base: 30, print: 5, transport: 20, total: 370, unit: 37 };
const METHOD = 'E2E Encomienda';
const GUIDE = `TC-${Date.now()}`;

interface Order {
  id: string;
  number: number;
  status: string;
  version: number;
  channel: string;
  total: number;
  shipmentReference: string | null;
  shipmentPhotoUrl: string | null;
  shipmentNote: string | null;
}
interface Purchase {
  id: string;
  number: number;
  units: number;
  total: number;
  products: string;
  results: { sold: number; reserved: number; lost: number; remaining: number; revenue: number; soldCost: number; profit: number } | null;
}

test.describe.serial('Gestión de la tienda (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  let store: string;
  let product: { id: string; code: string };
  let lot: Purchase;

  test.beforeAll(async () => {
    store = storeId(STORES.prueba);
    product = await apiOk<{ id: string; code: string }>('ownerPrueba', 'POST', `stores/${store}/products`, {
      name: NAME,
      description: 'Producto creado por las pruebas automatizadas; se archiva al terminar.',
      price: PRICE,
      stock: 0,
      status: 'active',
    });
  });

  test.afterAll(async () => {
    if (product) await api('ownerPrueba', 'PUT', `stores/${store}/products/${product.id}/status`, { status: 'archived' });
  });

  const open = async (page: Page, path: string) => {
    await signInAdmin(page, 'ownerPrueba');
    await page.goto(`${env.adminUrl}/tienda/${store}/${path}`);
  };
  const lotNow = async () => (await apiOk<Purchase>('ownerPrueba', 'GET', `stores/${store}/inventory/purchases/${lot.id}`)).results;
  const stock = async () => (await apiOk<{ stock: number }>('ownerPrueba', 'GET', `stores/${store}/products/${product.id}`)).stock;

  test('Registrar compra: el resumen calcula el lote y suma el stock', async ({ page }) => {
    await open(page, 'inventario/compras/nueva');
    await expect(page.locator('h1')).toHaveText('Registrar compra');
    await page.getByRole('combobox').first().fill(NAME);
    await page.getByRole('list', { name: 'Resultados' }).getByRole('button', { name: new RegExp(NAME) }).click();
    await page.getByRole('button', { name: 'Listo', exact: true }).click();
    await page.getByLabel('Cantidad', { exact: true }).fill(String(LOT.units));
    await page.getByLabel('Costo de compra por unidad').fill(String(LOT.base));

    await addCost(page, 'Estampado E2E', LOT.print, 'Por prenda');
    await addCost(page, 'Transporte E2E', LOT.transport, 'Todo el lote');

    const receipt = page.getByRole('complementary', { name: 'Resumen del lote' });
    await expect(receipt).toContainText(bs(LOT.total));
    await expect(receipt).toContainText(bs(LOT.unit));
    // Vender las 10 a Bs 100 daría 1.000 − 370.
    await expect(receipt).toContainText(bs(PRICE * LOT.units - LOT.total));
    await receipt.getByRole('button', { name: 'Registrar compra' }).click();
    await expect(page).toHaveURL(/inventario\/compras$/);

    const list = await apiOk<{ items: Purchase[] }>('ownerPrueba', 'GET', `stores/${store}/inventory/purchases?q=${encodeURIComponent(NAME)}`);
    lot = list.items[0];
    expect(lot).toMatchObject({ units: LOT.units, total: LOT.total });
    expect(await stock()).toBe(LOT.units);
    expect(await lotNow()).toMatchObject({ sold: 0, remaining: LOT.units, profit: 0 });
  });

  test('Vender en el mostrador: cobra con descuento y queda entregado', async ({ page }) => {
    await open(page, 'vender');
    const search = page.getByPlaceholder('Buscar por nombre o código');
    await search.fill(product.code);
    await expect(page.getByRole('list', { name: 'Productos encontrados' }).getByRole('button', { name: new RegExp(NAME) })).toBeVisible();
    // Enter con el código exacto lo añade, como un lector de códigos.
    await search.press('Enter');
    await page.getByRole('button', { name: 'Una más' }).click();
    await page.getByRole('textbox', { name: /^Descuento/ }).fill('20');
    await page.getByRole('button', { name: 'Efectivo', exact: true }).click();
    await page.getByRole('button', { name: /Cobrar/ }).first().click();
    const notice = page.locator('os-notice', { hasText: 'registrada' });
    await expect(notice).toContainText(bs(180));
    const id = (await notice.getByRole('link', { name: /Ver la venta/ }).getAttribute('href'))?.split('/').at(-1);
    const sale = await apiOk<Order>('ownerPrueba', 'GET', `stores/${store}/orders/${id}`);
    expect(sale).toMatchObject({ status: 'delivered', channel: 'counter', total: 180 });
    expect(await stock()).toBe(8);
  });

  test('Pedido manual: se registra ya pagado y descuenta stock', async ({ page }) => {
    const customer = `Manual ${RUN}`;
    await open(page, 'pedidos/nuevo');
    await page.getByLabel('Nombre', { exact: true }).fill(customer);
    await page.getByPlaceholder('Buscar producto por nombre o código').fill(product.code);
    await page.getByRole('list', { name: 'Productos encontrados' }).getByRole('button', { name: new RegExp(NAME) }).click();
    await page.getByRole('radio').first().check();
    await page.locator('label', { has: page.getByRole('checkbox') }).last().click();
    await page.getByRole('button', { name: 'Transferencia', exact: true }).click();
    await page.locator('header').getByRole('button', { name: /Registrar|Guardar/ }).click();
    await expect(page.locator('h1')).toHaveText(/^Pedido #\d{4,}$/);
    const order = await findOrder(store, customer);
    expect(order).toMatchObject({ status: 'paid', channel: 'admin', total: PRICE });
    expect(await stock()).toBe(7);
  });

  test('Encomienda: se despacha con número, foto y mensaje, y el cliente los ve', async ({ page }) => {
    const customer = `Encomienda ${RUN}`;
    const accessToken = randomBytes(24).toString('base64url');
    await apiOk(null, 'POST', `public/stores/${store}/checkout`, {
      attemptKey: accessToken,
      customerName: customer,
      customerPhone: '71234567',
      deliveryMethodId: await ensureParcelMethod(store),
      deliveryCity: 'Cochabamba',
      deliveryCarrier: 'Trans Copacabana',
      // En una encomienda este campo es «Quién recoge».
      deliveryAddress: 'Ana Pérez, CI 1234567',
      items: [{ productId: product.id, quantity: 1 }],
    });
    const order = await findOrder(store, customer);
    // La comisión de la encomienda se cobra, pero no es ganancia del lote.
    expect(order.total).toBe(PRICE + 10);
    await apiOk('ownerPrueba', 'POST', `stores/${store}/orders/${order.id}/status`, { status: 'paid', version: order.version, paymentMethod: 'cash' });

    await open(page, `pedidos/${order.id}`);
    const panel = page.locator('.action-panel');
    await page.locator('header').getByRole('button', { name: 'Marcar como enviado' }).click();
    await panel.getByRole('textbox', { name: /^Número de guía/ }).fill(GUIDE);
    await panel.locator('input[type="file"]').setInputFiles({ name: 'guia.png', mimeType: 'image/png', buffer: rgbPng(240, () => [240, 240, 235]) });
    await expect(panel.getByText('Lista. Tu cliente la verá en su pedido.')).toBeVisible({ timeout: 20_000 });
    await panel.getByRole('button', { name: 'Marcar como enviado' }).click();
    await expect.poll(async () => (await findOrder(store, customer)).status).toBe('shipped');
    await page.getByRole('button', { name: 'Ahora no' }).click({ timeout: 10_000 }).catch(() => undefined);
    // Con la encomienda despachada, nuestra parte terminó: no se propone «Entregado».
    await expect(page.locator('header').getByRole('button', { name: 'Marcar como entregado' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Editar guía' }).click();
    await panel.getByRole('textbox', { name: /^Mensaje para el cliente/ }).fill('Sale hoy en la noche');
    await panel.getByRole('button', { name: 'Guardar guía' }).click();
    await expect(panel).toHaveCount(0);
    const sent = await apiOk<Order>('ownerPrueba', 'GET', `stores/${store}/orders/${order.id}`);
    expect(sent).toMatchObject({ shipmentReference: GUIDE, shipmentNote: 'Sale hoy en la noche' });
    expect(sent.shipmentPhotoUrl, 'editar el mensaje conserva la foto').toBeTruthy();

    await page.goto(`${env.storeUrl(STORES.prueba)}/pedido/${accessToken}`);
    await expect(page.getByText(GUIDE)).toBeVisible();
    await expect(page.getByText('Sale hoy en la noche')).toBeVisible();
    const photo = page.getByRole('img', { name: 'Guía de la encomienda' });
    await scrollTo(photo);
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth), 'la foto carga').toBe(240);
  });

  test('la compra muestra la ganancia de lo vendido, y ya no se puede anular', async ({ page }) => {
    // 2 en mostrador (180) + 1 a mano (100) + 1 encomienda (100, sin su comisión) = 380 − 4 × 37 = 232.
    expect(await lotNow()).toMatchObject({ sold: 4, reserved: 0, remaining: 6, revenue: 380, soldCost: 148, profit: 232 });
    await open(page, `inventario/compras/${lot.id}`);
    await expect(page.getByText(bs(232)).first()).toBeVisible();
    await expect(page.getByText(/Quedan 6 en stock/)).toBeVisible();

    // Una merma es pérdida del lote; no cambia la ganancia de lo vendido.
    await apiOk('ownerPrueba', 'POST', `stores/${store}/inventory/movements`, { productId: product.id, reason: 'loss', quantity: 1, note: 'Prueba automatizada' });
    expect(await lotNow()).toMatchObject({ sold: 4, lost: 1, remaining: 5, profit: 232 });
    expect((await api('ownerPrueba', 'POST', `stores/${store}/inventory/purchases/${lot.id}/cancel`)).status).toBe(409);
  });
});

/** Importe como lo escribe el admin: «Bs 370,00» (con cualquier espacio). */
function bs(amount: number): RegExp {
  const [int, dec] = amount.toFixed(2).split('.');
  return new RegExp(`Bs\\s?${int.replace(/\B(?=(\d{3})+$)/g, '\\.?')},${dec}`);
}

async function addCost(page: Page, concept: string, amount: number, mode: 'Por prenda' | 'Todo el lote'): Promise<void> {
  await page.getByRole('group', { name: 'Añadir un costo' }).getByRole('button', { name: /Otro costo/ }).click();
  await page.getByLabel('Qué pagaste').last().fill(concept);
  await page.getByLabel(`Monto de ${concept}`).fill(String(amount));
  await page.getByRole('group', { name: `Cómo se cobra ${concept}` }).getByRole('button', { name: mode }).click();
}

async function ensureParcelMethod(store: string): Promise<string> {
  const methods = await apiOk<{ id: string; name: string; active: boolean }[]>('ownerPrueba', 'GET', `stores/${store}/delivery-methods`);
  const found = methods.find((m) => m.name === METHOD);
  if (found?.active) return found.id;
  const body = { name: METHOD, type: 'delivery', price: 10, asksCity: true, asksCarrier: true, active: true };
  if (found) return (await apiOk<{ id: string }>('ownerPrueba', 'PUT', `stores/${store}/delivery-methods/${found.id}`, body)).id;
  return (await apiOk<{ id: string }>('ownerPrueba', 'POST', `stores/${store}/delivery-methods`, body)).id;
}

async function findOrder(store: string, customer: string): Promise<Order> {
  const page = await apiOk<{ items: (Order & { customerName: string })[] }>('ownerPrueba', 'GET', `stores/${store}/orders?view=all&q=${encodeURIComponent(customer)}`);
  const order = page.items.find((o) => o.customerName === customer);
  if (!order) throw new Error(`No se encontró el pedido de ${customer}`);
  return apiOk<Order>('ownerPrueba', 'GET', `stores/${store}/orders/${order.id}`);
}
