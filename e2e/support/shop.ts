import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { STORES, env } from './env';
import { RUN, api, apiOk, expect, signInAdmin } from './fixtures';
import { storeId } from './state';

/**
 * Lo que varias pruebas preparan en la tienda «prueba» antes de empezar: productos, formas de
 * entrega y pedidos, siempre por la API y como dueño.
 */
export interface TestProduct {
  id: string;
  code: string;
  slug: string;
  name: string;
  stock: number;
}
export interface TestOrder {
  id: string;
  number: number;
  status: string;
  version: number;
  total: number;
  expiresAt: string | null;
  remindedAt: string | null;
}

const base = () => `stores/${storeId(STORES.prueba)}`;

export const owner = <T = unknown>(method: string, path: string, body?: unknown) => apiOk<T>('ownerPrueba', method, `${base()}/${path}`, body);

export function newProduct(name: string, data: Record<string, unknown> = {}): Promise<TestProduct> {
  return owner('POST', 'products', {
    name: `${name} ${RUN}`,
    description: 'Producto creado por las pruebas automatizadas; se archiva al terminar.',
    price: 100,
    stock: 10,
    status: 'active',
    ...data,
  });
}

export async function archive(...products: (TestProduct | undefined)[]): Promise<void> {
  for (const p of products) if (p) await api('ownerPrueba', 'PUT', `${base()}/products/${p.id}/status`, { status: 'archived' });
}

export const stockOf = async (productId: string) => (await owner<{ stock: number }>('GET', `products/${productId}`)).stock;

export async function pickupMethod(): Promise<string> {
  const name = 'E2E Recojo';
  const found = (await owner<{ id: string; name: string; active: boolean }[]>('GET', 'delivery-methods')).find((m) => m.name === name);
  if (found?.active) return found.id;
  const body = { name, type: 'pickup', pickupAddress: 'Dirección de prueba (E2E)', price: 0, active: true };
  return (await owner<{ id: string }>(found ? 'PUT' : 'POST', found ? `delivery-methods/${found.id}` : 'delivery-methods', body)).id;
}

/** Compra como lo hace un cliente sin cuenta en la tienda. */
export async function buy(customer: string, items: { productId: string; variantId?: string; quantity: number }[]): Promise<TestOrder & { token: string }> {
  const token = randomBytes(24).toString('base64url');
  const customerName = `${customer} ${RUN}`;
  await apiOk(null, 'POST', `public/${base()}/checkout`, { attemptKey: token, customerName, customerPhone: '71234567', deliveryMethodId: await pickupMethod(), items });
  const found = (await owner<{ items: { id: string; customerName: string }[] }>('GET', `orders?view=all&q=${encodeURIComponent(customerName)}`)).items.find((o) => o.customerName === customerName);
  if (!found) throw new Error(`No se encontró el pedido de ${customerName}`);
  return { ...(await orderById(found.id)), token };
}

export const orderById = (id: string) => owner<TestOrder>('GET', `orders/${id}`);

/** Lleva el pedido por esos estados, uno tras otro. */
export async function moveOrder(id: string, ...steps: string[]): Promise<TestOrder> {
  let order = await orderById(id);
  for (const status of steps) {
    order = await owner<TestOrder>('POST', `orders/${id}/status`, { status, version: order.version, ...(status === 'paid' ? { paymentMethod: 'cash' } : {}) });
  }
  return order;
}

export async function openAdmin(page: Page, path: string): Promise<void> {
  await signInAdmin(page, 'ownerPrueba');
  await page.goto(`${env.adminUrl}/tienda/${storeId(STORES.prueba)}/${path}`);
}

/**
 * Añade al carrito desde la ficha. La página llega pintada del servidor y hasta que Angular la
 * redibuja un toque se pierde (pendiente en la tienda, ver CLAUDE.md): se repite hasta que entra.
 */
export async function addToCart(page: Page, text: string): Promise<Locator> {
  const cart = page.getByRole('dialog', { name: 'Tu carrito' });
  await expect(async () => {
    if (!(await cart.isVisible())) await page.getByRole('button', { name: /Añadir al carrito/ }).first().click();
    await expect(cart.getByText(text).first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  return cart;
}

/** Captura para revisar el aspecto a mano: tmp/e2e/pantallas/<nombre>.png. No compara nada. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(__dirname, '../../tmp/e2e/pantallas', `${name}.png`), fullPage: true });
}

/** Importe como lo escribe la interfaz: «Bs 1.370,00» (con cualquier espacio). */
export function bs(amount: number): RegExp {
  const [int, dec] = Math.abs(amount).toFixed(2).split('.');
  return new RegExp(`Bs\\s?${int.replace(/\B(?=(\d{3})+$)/g, '\\.?')},${dec}`);
}
