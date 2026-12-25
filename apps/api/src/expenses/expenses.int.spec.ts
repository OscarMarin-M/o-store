import { addMonths, expenseInputSchema } from '@o-stores/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { TenantDbService } from '../catalog/tenant-db.service';
import { ReportsService } from '../reports/reports.service';
import { createTestStore, type TestStore } from '../testing/pglite';
import { ExpensesService } from './expenses.service';

const user: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'dueno@tienda.bo' };
const storeId = 'store-test';

describe('gastos del negocio (Postgres en memoria)', () => {
  let store: TestStore;
  let expenses: ExpensesService;
  let reports: ReportsService;
  const add = (spentOn: string, category: string, amount: number, extra: object = {}) =>
    expenses.create(storeId, expenseInputSchema.parse({ spentOn, category, amount, ...extra }), user);

  beforeAll(async () => {
    store = await createTestStore();
    const tenants = store.tenants as unknown as TenantDbService;
    expenses = new ExpensesService(tenants);
    reports = new ReportsService(tenants);
  }, 60_000);
  afterAll(() => store?.close());

  it('valida lo mínimo', () => {
    const errors = (input: object) => expenseInputSchema.safeParse(input).error?.issues.map((i) => i.path[0]);
    expect(errors({})).toEqual(['spentOn', 'category', 'amount']);
    expect(errors({ spentOn: '2026-01-31', category: 'rent', amount: 0 })).toEqual(['amount']);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });

  it('suma cada mes con su primer y último día, sin errores de centavos', async () => {
    await add('2026-01-31', 'rent', 1200, { monthly: true, detail: '  Taller Sopocachi ' });
    await add('2026-01-01', 'advertising', 0.1);
    await add('2026-01-15', 'advertising', 0.2);
    await add('2025-12-31', 'other', 999);
    const january = await expenses.month(storeId, '2026-01');
    expect(january).toMatchObject({
      total: 1200.3,
      byCategory: [{ category: 'rent', amount: 1200 }, { category: 'advertising', amount: 0.3 }],
      toCopy: { count: 0, amount: 0 },
    });
    expect(january.items.map((i) => i.spentOn)).toEqual(['2026-01-31', '2026-01-15', '2026-01-01']);
    expect(january.items[0]).toMatchObject({ detail: 'Taller Sopocachi', monthly: true, createdByEmail: user.email });
  });

  it('copia los fijos al mes siguiente una sola vez, aunque se pulse dos a la vez', async () => {
    expect((await expenses.month(storeId, '2026-02')).toCopy).toEqual({ count: 1, amount: 1200 });
    await Promise.all([expenses.copyMonthly(storeId, '2026-02', user), expenses.copyMonthly(storeId, '2026-02', user)]);
    const february = await expenses.month(storeId, '2026-02');
    // Febrero no tiene 31: pasa al último día.
    expect(february.items).toMatchObject([{ spentOn: '2026-02-28', amount: 1200, monthly: true }]);
    expect(february.toCopy.count).toBe(0);
    await expenses.copyMonthly(storeId, '2026-03', user);
    expect((await expenses.month(storeId, '2026-03')).total).toBe(1200);
  });

  it('se corrige y se borra; lo que ya no existe lo dice', async () => {
    const [copy] = (await expenses.month(storeId, '2026-02')).items;
    await expenses.update(storeId, copy.id, expenseInputSchema.parse({ spentOn: '2026-02-10', category: 'rent', amount: 1300 }));
    expect(await expenses.month(storeId, '2026-02')).toMatchObject({ total: 1300, items: [{ spentOn: '2026-02-10', monthly: false }] });
    await expenses.remove(storeId, copy.id);
    // Borrada la copia, enero vuelve a ofrecerla.
    expect((await expenses.month(storeId, '2026-02')).toCopy.count).toBe(1);
    await expect(expenses.remove(storeId, copy.id)).rejects.toThrow('ya no existe');
  });

  it('Reportes los suma en su periodo y compara con el anterior', async () => {
    const report = await reports.sales(storeId, '2026-01-01', '2026-01-31');
    expect(report.expenses).toMatchObject({ total: 1200.3, byCategory: [{ category: 'rent' }, { category: 'advertising' }] });
    expect(report.previousExpenses).toBe(999);
  });
});
