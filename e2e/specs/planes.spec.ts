import { ACCOUNTS, STORES, env } from '../support/env';
import { api, apiOk, expect, expectNoHorizontalOverflow, signInAdmin, test } from '../support/fixtures';
import { bs, openAdmin, shot } from '../support/shop';
import { storeId } from '../support/state';

/** Planes de las tiendas. ESCRIBE: le pone un plan a la tienda prueba y se lo quita al terminar. */
test.describe.serial('Planes y cobros (tienda prueba)', () => {
  test.skip(!env.canWrite || !ACCOUNTS.superAdmin, 'Escribe en la base y necesita E2E_SUPER_ADMIN: npm run e2e:local');

  const plans = () => `platform/plans/${storeId(STORES.prueba)}`;
  const inDays = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date(Date.now() + n * 86_400_000));
  type Payment = { id: string; paidUntil: string; previousUntil: string };
  const payments = () => apiOk<Payment[]>('superAdmin', 'GET', `${plans()}/payments`);
  const clean = async () => {
    for (const p of await payments()) await apiOk('superAdmin', 'DELETE', `${plans()}/payments/${p.id}`);
    await apiOk('superAdmin', 'DELETE', plans());
  };

  test.beforeAll(clean);
  test.afterAll(clean);

  test('se pone un plan vencido y el dueño ve el aviso, no el personal ni otras tiendas', async ({ page, browser }) => {
    await signInAdmin(page, 'superAdmin');
    await page.goto(`${env.adminUrl}/plataforma/tiendas`);
    await page.getByRole('button', { name: 'Poner plan a Tienda Prueba' }).click();
    await page.getByRole('button', { name: 'Guardar plan' }).click();
    await expect(page.getByText('Ponle un nombre. Ej.: Básico')).toBeVisible();
    await expect(page.getByText('Escribe cuánto. Ej.: 250')).toBeVisible();

    await page.getByRole('textbox', { name: 'Nombre del plan' }).fill('Básico');
    await page.getByRole('textbox', { name: 'Al mes' }).fill('250,50');
    await page.getByLabel('Pagado hasta').fill(inDays(-4));
    await page.getByRole('button', { name: 'Guardar plan' }).click();
    const row = page.getByRole('row', { name: /Tienda Prueba Básico/ });
    await expect(row).toContainText(bs(250.5));
    await expect(row).toContainText('Venció hace 4 días');

    const owner = await browser.newPage();
    await openAdmin(owner, 'inicio');
    await expect(owner.getByText(/Tu plan Básico venció el \d+ de \w+\./)).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Escribir por WhatsApp' })).toHaveAttribute('href', /wa\.me\/59170000000\?text=.*B%C3%A1sico/);
    await shot(owner, 'plan-aviso');
    await owner.close();
    // La tienda sigue abierta.
    expect((await page.request.get(`${env.apiUrl}/public/stores/resolve?host=prueba.localhost`)).status()).toBe(200);
  });

  test('registrar un pago pone la tienda al día y quita el aviso; anularlo lo devuelve', async ({ page, browser }) => {
    await signInAdmin(page, 'superAdmin');
    await page.goto(`${env.adminUrl}/plataforma/tiendas`);
    const row = page.getByRole('row', { name: /Tienda Prueba Básico/ });
    await page.getByRole('button', { name: 'Registrar pago de Tienda Prueba' }).click();
    await page.getByRole('combobox', { name: 'Meses que paga' }).selectOption('3');
    await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('751,50');
    await page.getByRole('textbox', { name: /^N.º de transacción/ }).fill('80214455');
    await shot(page, 'plan-pago');
    await page.getByRole('button', { name: 'Registrar pago', exact: true }).click();
    await expect(page.getByText(/^Pago de Tienda Prueba registrado: pagado hasta el/)).toBeVisible();
    await expect(row).toContainText('Al día');
    await shot(page, 'planes');

    const owner = await browser.newPage();
    await openAdmin(owner, 'inicio');
    await expect(owner.getByText('Lo que espera tu atención hoy.')).toBeVisible();
    await owner.waitForLoadState('networkidle');
    await expect(owner.getByText(/Tu plan Básico venció/)).toHaveCount(0);
    await owner.close();

    // El mismo pago enviado otra vez (la pantalla de otra persona, vieja) no suma otros meses.
    const [last] = await payments();
    const again = await api('superAdmin', 'POST', `${plans()}/payments`, { amount: 751.5, paidOn: inDays(0), previousUntil: last.previousUntil, paidUntil: last.paidUntil, reference: null });
    expect(again.status).toBe(409);

    await page.getByRole('button', { name: 'Registrar pago de Tienda Prueba' }).click();
    await expect(page.getByText(/n\.º 80214455/)).toBeVisible();
    await page.getByRole('button', { name: 'Anular' }).click();
    await page.getByRole('button', { name: 'Anular pago' }).click();
    await expect(row).toContainText('Venció hace 4 días');
  });

  test('solo la plataforma ve y cambia los planes', async () => {
    const plan = { name: 'Gratis', monthlyAmount: 1, paidUntil: inDays(900) };
    expect((await api('ownerPrueba', 'PUT', plans(), plan)).status).toBe(403);
    expect((await api('ownerPrueba', 'GET', 'platform/plans')).status).toBe(403);
    expect((await api('ownerPrueba', 'GET', `${plans()}/payments`)).status).toBe(403);
    expect((await api('ownerPrueba', 'GET', `stores/${storeId(STORES.tcg)}/plan-notice`)).status).toBe(403);
    expect((await api('staffTcg', 'GET', `stores/${storeId(STORES.tcg)}/plan-notice`)).status).toBe(403);
  });

  test('en el celular cabe en 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signInAdmin(page, 'superAdmin');
    await page.goto(`${env.adminUrl}/plataforma/tiendas`);
    await page.getByRole('button', { name: 'Registrar pago de Tienda Prueba' }).click();
    await expect(page.getByRole('heading', { name: 'Registrar pago de Tienda Prueba' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, 'planes-movil');
  });
});
