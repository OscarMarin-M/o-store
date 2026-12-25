import { Injectable, NotFoundException } from '@nestjs/common';
import { addMonths, type ExpenseInput, type ExpenseMonthDto, type ExpenseSummaryDto } from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { TenantDbService } from '../catalog/tenant-db.service';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

const NOT_FOUND = 'Este gasto ya no existe; recarga la página';
const spentOn = sql<string>`to_char(expenses.spent_on, 'YYYY-MM-DD')`;

/** Gastos del negocio, mes a mes (solo el dueño). */
@Injectable()
export class ExpensesService {
  constructor(private readonly tenants: TenantDbService) {}

  async month(storeId: string, month: string): Promise<ExpenseMonthDto> {
    const { db } = await this.tenants.forStore(storeId);
    const [from, to] = bounds(month);
    const [items, summary, toCopy] = await Promise.all([
      db
        .selectFrom('expenses')
        .select(['id', spentOn.as('spentOn'), 'category', 'detail', 'amount', 'monthly', 'createdByEmail'])
        .where('spentOn', '>=', from)
        .where('spentOn', '<=', to)
        .orderBy('expenses.spentOn', 'desc')
        .orderBy('createdAt', 'desc')
        .execute(),
      expensesIn(db, from, to),
      this.pendingCopies(db, month),
    ]);
    return {
      month,
      items: items.map((i) => ({ ...i, amount: Number(i.amount) })),
      ...summary,
      toCopy: { count: toCopy.length, amount: toCopy.reduce((sum, e) => sum + Math.round(Number(e.amount) * 100), 0) / 100 },
    };
  }

  async create(storeId: string, input: ExpenseInput, user: AuthUser): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    await db.insertInto('expenses').values({ ...input, createdBy: user.id, createdByEmail: user.email }).execute();
  }

  async update(storeId: string, id: string, input: ExpenseInput): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await db.updateTable('expenses').set({ ...input, updatedAt: new Date() }).where('id', '=', id).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw new NotFoundException(NOT_FOUND);
  }

  async remove(storeId: string, id: string): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await db.deleteFrom('expenses').where('id', '=', id).executeTakeFirst();
    if (result.numDeletedRows === 0n) throw new NotFoundException(NOT_FOUND);
  }

  /** Copia al mes los gastos fijos del anterior, el mismo día (el 31 pasa al último que haya). */
  async copyMonthly(storeId: string, month: string, user: AuthUser): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    const rows = await this.pendingCopies(db, month);
    if (!rows.length) return;
    const last = Number(bounds(month)[1].slice(-2));
    await db
      .insertInto('expenses')
      .values(
        rows.map((e) => ({
          spentOn: `${month}-${String(Math.min(last, Number(e.spentOn.slice(-2)))).padStart(2, '0')}`,
          category: e.category,
          detail: e.detail,
          amount: e.amount,
          monthly: true,
          copiedFrom: e.id,
          createdBy: user.id,
          createdByEmail: user.email,
        })),
      )
      // Dos clics a la vez: el segundo no repite nada.
      .onConflict((oc) => oc.column('copiedFrom').doNothing())
      .execute();
  }

  /** Fijos del mes anterior sin copia. Uno copiado y luego borrado se vuelve a ofrecer. */
  private pendingCopies(db: Db, month: string) {
    const [from, to] = bounds(addMonths(month, -1));
    return db
      .selectFrom('expenses')
      .select(['id', spentOn.as('spentOn'), 'category', 'detail', 'amount'])
      .where('monthly', '=', true)
      .where('spentOn', '>=', from)
      .where('spentOn', '<=', to)
      .where('id', 'not in', db.selectFrom('expenses as copy').select('copy.copiedFrom').where('copy.copiedFrom', 'is not', null).$castTo<{ copiedFrom: string }>())
      .execute();
  }
}

/** Total y por categoría entre dos días, ambos incluidos. */
export async function expensesIn(db: Db, from: string, to: string): Promise<ExpenseSummaryDto> {
  const rows = await db
    .selectFrom('expenses')
    .select(['category', sql<string>`sum(amount)`.as('amount')])
    .where('spentOn', '>=', from)
    .where('spentOn', '<=', to)
    .groupBy('category')
    .execute();
  const byCategory = rows.map((r) => ({ category: r.category, amount: Number(r.amount) })).sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
  return { total: byCategory.reduce((sum, c) => sum + Math.round(c.amount * 100), 0) / 100, byCategory };
}

/** Primer y último día de un mes AAAA-MM. */
function bounds(month: string): [string, string] {
  const next = new Date(`${addMonths(month, 1)}-01T00:00:00Z`);
  return [`${month}-01`, new Date(next.getTime() - 86_400_000).toISOString().slice(0, 10)];
}
