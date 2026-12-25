import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { env, type Account } from './env';
import { session, state } from './state';

/** Respuesta de la API: estado y cuerpo ya leído. */
export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
}

/** Llama a la API como una cuenta de prueba (o sin sesión). */
export async function api<T = unknown>(
  account: Account | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {};
  if (account) headers['Authorization'] = `Bearer ${session(account).access_token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${env.apiUrl}/${path.replace(/^\//, '')}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // CSV u otro texto
  }
  return { status: res.status, body: parsed as T };
}

/** Como `api`, pero falla la prueba si la respuesta no es 2xx. */
export async function apiOk<T = unknown>(account: Account | null, method: string, path: string, body?: unknown): Promise<T> {
  const res = await api<T>(account, method, path, body);
  expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body;
}

/** Deja la página con la sesión de la cuenta ya puesta, como si hubiera entrado al admin. */
export async function signInAdmin(page: Page, account: Account): Promise<void> {
  const { storageKey } = state();
  await page.addInitScript(
    ([key, value]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    },
    [storageKey, JSON.stringify(session(account))] as const,
  );
}

/** Ninguna página debe desbordarse a lo ancho (sobre todo a 390 px). */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'La página se desborda a lo ancho').toBeLessThanOrEqual(1);
}

/** Baja hasta el elemento. Reintenta: la página llega pintada del servidor y Angular lo cambia al hidratar. */
export async function scrollTo(target: Locator): Promise<void> {
  await expect(() => target.scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 15_000 });
}

/** Los recursos que fallan los vigilan las pruebas; aquí solo cuentan los errores de código. */
const IGNORED_CONSOLE = [/Failed to load resource/i];

/**
 * `test` con vigilancia de errores: cualquier excepción de la página o `console.error`
 * hace fallar la prueba al final (con la lista de mensajes).
 */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error' && !IGNORED_CONSOLE.some((r) => r.test(m.text()))) errors.push(`console: ${m.text()}`);
      });
      await use(errors);
      expect(errors, 'Errores en la consola del navegador').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Marca única por ejecución para reconocer lo que crean las pruebas. */
export const RUN = `E2E-${new Date().toISOString().slice(5, 16).replace(/[-T:]/g, '')}`;
