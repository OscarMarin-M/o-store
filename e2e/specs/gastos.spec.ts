import { env } from '../support/env';
import { RUN, expect, expectNoHorizontalOverflow, test } from '../support/fixtures';
import { openAdmin, owner, shot } from '../support/shop';

/** Gastos del negocio. ESCRIBE en la tienda prueba: dos gastos, que se borran al terminar. */
test.describe.serial('Gastos (tienda prueba)', () => {
  test.skip(!env.canWrite, 'Escribe en la base: npm run e2e:local o E2E_ESCRIBIR=1');

  const detail = `Alquiler taller ${RUN}`;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
  const month = today.slice(0, 7);
  const [year, m] = month.split('-').map(Number);
  const before = new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7);
  type Month = { items: { id: string; detail: string | null }[] };

  test.beforeAll(() => owner('POST', 'expenses', { spentOn: `${before}-05`, category: 'rent', amount: 1200, detail, monthly: true }));
  test.afterAll(async () => {
    for (const mes of [month, before]) {
      const mine = (await owner<Month>('GET', `expenses?month=${mes}`)).items.filter((e) => e.detail?.endsWith(RUN));
      for (const e of mine) await owner('DELETE', `expenses/${e.id}`);
    }
  });

  test('anota un gasto y copia los fijos del mes anterior', async ({ page }) => {
    await openAdmin(page, 'gastos');
    await page.getByRole('button', { name: 'Anotar gasto' }).click();
    await expect(page.getByText('Escribe cuánto. Ej.: 350')).toBeVisible();
    await expect(page.getByText('Elige en qué')).toBeVisible();

    await page.getByRole('textbox', { name: 'Cuánto' }).fill('350,50');
    await page.getByRole('combobox', { name: 'En qué' }).selectOption({ label: 'Publicidad' });
    await page.getByRole('textbox', { name: /^Detalle/ }).fill(`Anuncio ${RUN}`);
    await page.getByRole('button', { name: 'Anotar gasto' }).click();
    await expect(page.getByRole('row', { name: new RegExp(`Anuncio ${RUN}`) })).toContainText(/Bs\s?350,50/);

    await page.getByRole('button', { name: 'Copiar a este mes' }).click();
    await expect(page.getByRole('row', { name: new RegExp(detail) })).toContainText('cada mes');
    await expect(page.getByRole('button', { name: 'Copiar a este mes' })).toHaveCount(0);
    await shot(page, 'gastos');
  });

  test('corrige y borra, también desde el celular', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdmin(page, 'gastos');
    await page.getByRole('button', { name: `Corregir ${detail}` }).click();
    await page.getByRole('textbox', { name: 'Cuánto' }).fill('1300');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByRole('row', { name: new RegExp(detail) })).toContainText(/Bs\s?1\.300,00/);
    await expectNoHorizontalOverflow(page);
    await shot(page, 'gastos-movil');
    await page.getByRole('button', { name: `Borrar Anuncio ${RUN}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Borrar gasto' }).click();
    await expect(page.getByRole('row', { name: new RegExp(`Anuncio ${RUN}`) })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mes anterior' }).click();
    await expect(page).toHaveURL(new RegExp(`mes=${before}`));
    await expect(page.getByRole('row', { name: new RegExp(detail) })).toContainText(/Bs\s?1\.200,00/);
  });

  test('Reportes los muestra junto a la ganancia', async ({ page }) => {
    await openAdmin(page, 'reportes');
    const figure = page.getByRole('list', { name: 'Resumen del periodo' }).getByRole('listitem').filter({ has: page.getByText('Gastos', { exact: true }) });
    await expect(figure).toContainText(/Bs\s?[\d.]+,\d\d/);
    await shot(page, 'gastos-reportes');
  });
});
