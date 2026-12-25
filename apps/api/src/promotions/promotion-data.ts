import type { AppliedPromotionDto, PromotionQuoteDto } from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import type { TenantDB } from '../database/types';
import { applyPromotions, type PromoLine, type PromoRule } from './promotion-engine';

type Db = QueryCreator<TenantDB>;

/** Grupos de estas promociones con lo que entra en cada uno, listos para el cálculo. */
export async function loadRules(db: Db, today: string): Promise<(PromoRule & { endsOn: string | null })[]> {
  const rows = await db
    .selectFrom('promotions')
    .select(['id', 'name', 'price', sql<string | null>`to_char(ends_on, 'YYYY-MM-DD')`.as('endsOn')])
    .where('active', '=', true)
    .where((eb) => eb.or([eb('startsOn', 'is', null), eb('startsOn', '<=', today)]))
    .where((eb) => eb.or([eb('endsOn', 'is', null), eb('endsOn', '>=', today)]))
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  if (!rows.length) return [];
  const groups = await loadGroups(db, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    priceCents: Math.round(Number(r.price) * 100),
    endsOn: r.endsOn,
    groups: (groups.get(r.id) ?? []).map((g) => ({
      quantity: g.quantity,
      all: g.scope === 'all',
      productIds: new Set(g.productIds),
      categoryIds: new Set(g.categoryIds),
    })),
  }));
}

export interface GroupRow {
  quantity: number;
  scope: 'all' | 'selected';
  productIds: string[];
  categoryIds: string[];
}

export async function loadGroups(db: Db, promotionIds: string[]): Promise<Map<string, GroupRow[]>> {
  const out = new Map<string, GroupRow[]>();
  if (!promotionIds.length) return out;
  const groups = await db.selectFrom('promotionGroups').selectAll().where('promotionId', 'in', promotionIds).orderBy('position').execute();
  const targets = groups.length
    ? await db.selectFrom('promotionTargets').selectAll().where('groupId', 'in', groups.map((g) => g.id)).execute()
    : [];
  for (const g of groups) {
    const mine = targets.filter((t) => t.groupId === g.id);
    out.set(g.promotionId, [
      ...(out.get(g.promotionId) ?? []),
      {
        quantity: g.quantity,
        scope: g.scope,
        productIds: mine.flatMap((t) => (t.productId ? [t.productId] : [])),
        categoryIds: mine.flatMap((t) => (t.categoryId ? [t.categoryId] : [])),
      },
    ]);
  }
  return out;
}

/** Cada categoría con las que la contienen (ella incluida). */
export async function categoryPaths(db: Db): Promise<(categoryId: string | null) => string[]> {
  const parents = new Map((await db.selectFrom('categories').select(['id', 'parentId']).execute()).map((c) => [c.id, c.parentId]));
  return (categoryId) => {
    const path: string[] = [];
    for (let id = categoryId; id && !path.includes(id); id = parents.get(id) ?? null) path.push(id);
    return path;
  };
}

/** Lo que descuentan las promociones de hoy a estas líneas, con su precio ya resuelto. */
export async function quotePromotions(
  db: Db,
  items: readonly { productId: string; unitCents: number; quantity: number }[],
  today: string,
): Promise<PromotionQuoteDto> {
  const rules = items.length ? await loadRules(db, today) : [];
  if (!rules.length) return { applied: [], discount: 0, hint: null };
  const pathOf = await categoryPaths(db);
  const categories = new Map(
    (await db.selectFrom('products').select(['id', 'categoryId']).where('id', 'in', [...new Set(items.map((i) => i.productId))]).execute()).map((p) => [p.id, p.categoryId]),
  );
  const lines: PromoLine[] = items.map((i) => ({
    productId: i.productId,
    categoryIds: pathOf(categories.get(i.productId) ?? null),
    unitCents: i.unitCents,
    quantity: i.quantity,
  }));
  return applyPromotions(lines, rules);
}

/** La columna jsonb llega como lista; por si acaso, también como texto. */
export function promotionList(value: AppliedPromotionDto[] | string): AppliedPromotionDto[] {
  const list = typeof value === 'string' ? (JSON.parse(value) as AppliedPromotionDto[]) : value;
  return Array.isArray(list) ? list : [];
}
