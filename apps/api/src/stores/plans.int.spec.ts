import { addMonthsToDate, planState, storePaymentInputSchema, storePlanInputSchema } from '@o-stores/contracts';
import type { Kysely } from 'kysely';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types';
import type { AppConfig } from '../config/app-config';
import type { DatabaseService } from '../database/database.service';
import type { DB } from '../database/types';
import { MIGRATIONS, createTestDb } from '../testing/pglite';
import { PlansService } from './plans.service';

const STORE = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const admin: AuthUser = { id: '11111111-1111-4111-8111-111111111111', email: 'plataforma@o-stores.bo' };

describe('fechas de los planes', () => {
  it('suma meses sin saltarse los cortos ni el año', () => {
    expect(addMonthsToDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToDate('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsToDate('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonthsToDate('2026-12-31', 12)).toBe('2027-12-31');
  });

  it('el último día pagado todavía cuenta', () => {
    expect(planState('2026-12-24', '2026-12-24')).toEqual({ kind: 'soon', days: 0 });
    expect(planState('2026-12-23', '2026-12-24')).toEqual({ kind: 'overdue', days: 1 });
    expect(planState('2026-12-29', '2026-12-24')).toEqual({ kind: 'soon', days: 5 });
    expect(planState('2026-12-30', '2026-12-24')).toEqual({ kind: 'ok', days: 6 });
  });
});

describe('planes de las tiendas (Postgres en memoria)', () => {
  let db: Kysely<DB>;
  let plans: PlansService;
  const pay = (previousUntil: string, paidUntil: string, amount = 250) =>
    plans.pay(STORE, storePaymentInputSchema.parse({ amount, paidOn: '2026-12-24', previousUntil, paidUntil, reference: ' 123 ' }), admin);
  const paidUntil = async () => (await plans.list()).find((p) => p.storeId === STORE)?.paidUntil;

  beforeAll(async () => {
    const migration = readFileSync(join(MIGRATIONS, 'platform/0007_store_plans.sql'), 'utf8');
    db = await createTestDb<DB>(`
      create schema platform; set search_path = platform;
      create table stores (id uuid primary key);
      insert into stores values ('${STORE}'), ('${OTHER}');
      ${migration}`);
    plans = new PlansService({ db } as unknown as DatabaseService, { platformWhatsapp: '70000000' } as AppConfig);
  }, 60_000);
  afterAll(() => db?.destroy());

  it('pide lo mínimo y que el pago avance la fecha', () => {
    const plan = storePlanInputSchema.safeParse({ name: ' ', monthlyAmount: 0, paidUntil: 'x' });
    expect(plan.error?.issues.map((i) => i.path[0])).toEqual(['name', 'monthlyAmount', 'paidUntil']);
    const payment = storePaymentInputSchema.safeParse({ amount: 250, paidOn: '2026-12-24', previousUntil: '2026-12-20', paidUntil: '2026-12-20', reference: null });
    expect(payment.error?.issues.map((i) => i.message)).toEqual(['Debe ser después de lo que ya estaba pagado']);
  });

  it('pone y cambia el plan sin anotar pagos', async () => {
    await plans.save(STORE, { name: 'Básico', monthlyAmount: 200, paidUntil: '2026-12-20' });
    await plans.save(STORE, { name: 'Completo', monthlyAmount: 250.5, paidUntil: '2026-12-20' });
    expect(await plans.list()).toEqual([{ storeId: STORE, name: 'Completo', monthlyAmount: 250.5, paidUntil: '2026-12-20' }]);
    expect(await plans.payments(STORE)).toEqual([]);
    await expect(plans.save('44444444-4444-4444-8444-444444444444', { name: 'X', monthlyAmount: 1, paidUntil: '2026-12-20' })).rejects.toThrow('Tienda no encontrada');
  });

  it('avisa al dueño solo cuando venció', async () => {
    expect(await plans.notice(STORE, '2026-12-20')).toBeNull();
    expect(await plans.notice(STORE, '2026-12-21')).toEqual({ name: 'Completo', paidUntil: '2026-12-20', whatsapp: '70000000' });
    expect(await plans.notice(OTHER, '2026-12-21')).toBeNull();
  });

  it('registrar un pago adelanta la fecha una sola vez, aunque se pulse dos', async () => {
    await pay('2026-12-20', '2027-01-20');
    await expect(pay('2026-12-20', '2027-01-20')).rejects.toThrow(/ya se registró/);
    expect(await paidUntil()).toBe('2027-01-20');
    expect(await plans.payments(STORE)).toMatchObject([{ amount: 250, paidOn: '2026-12-24', previousUntil: '2026-12-20', reference: '123', createdByEmail: admin.email }]);
    await expect(plans.pay(OTHER, { amount: 1, paidOn: '2026-12-24', previousUntil: '2026-12-20', paidUntil: '2026-12-21', reference: null }, admin)).rejects.toThrow('no tiene plan');
  });

  it('anula solo el último pago y vuelve a la fecha de antes', async () => {
    await pay('2027-01-20', '2027-03-20', 500);
    const [last, first] = await plans.payments(STORE);
    await expect(plans.undoPayment(STORE, first.id)).rejects.toThrow('Solo se puede anular el último pago');
    await plans.undoPayment(STORE, last.id);
    expect(await paidUntil()).toBe('2027-01-20');
    // Una fecha corregida a mano después del pago no se pisa.
    await plans.save(STORE, { name: 'Completo', monthlyAmount: 250, paidUntil: '2027-02-05' });
    await plans.undoPayment(STORE, first.id);
    expect(await paidUntil()).toBe('2027-02-05');
  });

  it('quitar el plan conserva los pagos', async () => {
    await pay('2027-02-05', '2027-03-05');
    await plans.remove(STORE);
    expect(await plans.list()).toEqual([]);
    expect(await plans.payments(STORE)).toHaveLength(1);
  });
});
