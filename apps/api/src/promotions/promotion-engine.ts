import type { AppliedPromotionDto, PromotionQuoteDto } from '@o-stores/contracts';

/** Una línea del carrito, con lo necesario para saber en qué promociones entra. */
export interface PromoLine {
  productId: string;
  /** Su categoría y las que la contienen. */
  categoryIds: readonly string[];
  unitCents: number;
  quantity: number;
}

export interface PromoGroup {
  quantity: number;
  /** Vale para cualquier producto. */
  all: boolean;
  productIds: ReadonlySet<string>;
  categoryIds: ReadonlySet<string>;
}

export interface PromoRule {
  id: string;
  name: string;
  priceCents: number;
  groups: readonly PromoGroup[];
}

export const fits = (group: PromoGroup, line: Pick<PromoLine, 'productId' | 'categoryIds'>): boolean =>
  group.all || group.productIds.has(line.productId) || line.categoryIds.some((id) => group.categoryIds.has(id));

/** Unidades tomadas de cada línea para armar una promoción. */
interface Fill {
  taken: number[];
  units: number;
  cents: number;
}

/** Todas las formas de ordenar los grupos (son 4 como mucho). */
function orders<T>(list: readonly T[]): T[][] {
  if (list.length < 2) return [[...list]];
  return list.flatMap((first, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [first, ...rest]));
}

/**
 * Llena los grupos con lo que queda, de lo más caro a lo más barato (lo que más le conviene
 * al cliente). Un producto que sirve para dos grupos puede quitarle el sitio a otro: se
 * prueban los grupos en todos los órdenes y gana el que más junta.
 */
function fill(lines: readonly PromoLine[], left: readonly number[], groupOrders: readonly PromoGroup[][]): Fill {
  let best: Fill = { taken: [], units: 0, cents: 0 };
  for (const groups of groupOrders) {
    const pick: Fill = { taken: lines.map(() => 0), units: 0, cents: 0 };
    for (const group of groups) {
      let need = group.quantity;
      for (let i = 0; i < lines.length && need > 0; i++) {
        const n = Math.min(need, left[i] - pick.taken[i]);
        if (n <= 0 || !fits(group, lines[i])) continue;
        pick.taken[i] += n;
        pick.units += n;
        pick.cents += n * lines[i].unitCents;
        need -= n;
      }
    }
    if (pick.units > best.units || (pick.units === best.units && pick.cents > best.cents)) best = pick;
  }
  return best;
}

/**
 * Promociones que tocan a un carrito. Cada unidad entra en una sola promoción; se aplica
 * primero la que más ahorra, tantas veces como alcance, y nunca una que salga más cara que
 * comprar suelto.
 */
export function applyPromotions(input: readonly PromoLine[], rules: readonly PromoRule[]): PromotionQuoteDto {
  // El orden no puede depender de cómo venga el carrito: mismo carrito, mismo descuento.
  const lines = [...input].sort((a, b) => b.unitCents - a.unitCents || (a.productId < b.productId ? -1 : 1));
  const left = lines.map((l) => l.quantity);
  const all = rules.map((rule) => ({
    rule,
    size: rule.groups.reduce((n, g) => n + g.quantity, 0),
    groupOrders: orders(rule.groups),
  }));
  const applied = new Map<string, { rule: PromoRule; times: number; cents: number }>();
  let open = all;
  while (open.length) {
    let best: { rule: PromoRule; pick: Fill; saving: number } | null = null;
    const next: typeof all = [];
    for (const candidate of open) {
      const pick = fill(lines, left, candidate.groupOrders);
      const saving = pick.cents - candidate.rule.priceCents;
      // Lo que queda solo baja: si ya no completa o no ahorra, no volverá a hacerlo.
      if (pick.units < candidate.size || saving <= 0) continue;
      next.push(candidate);
      if (!best || saving > best.saving) best = { rule: candidate.rule, pick, saving };
    }
    if (!best) break;
    best.pick.taken.forEach((n, i) => (left[i] -= n));
    const before = applied.get(best.rule.id) ?? { rule: best.rule, times: 0, cents: 0 };
    applied.set(best.rule.id, { ...before, times: before.times + 1, cents: before.cents + best.saving });
    open = next;
  }

  const list: AppliedPromotionDto[] = [...applied.values()].map((a) => ({
    id: a.rule.id,
    name: a.rule.name,
    times: a.times,
    saving: a.cents / 100,
  }));
  return {
    applied: list,
    discount: [...applied.values()].reduce((sum, a) => sum + a.cents, 0) / 100,
    hint: nextHint(lines, left, all),
  };
}

/**
 * La promoción a la que le falta una sola unidad, si completarla ahorraría de verdad: con
 * lo que falta al precio medio de lo que ya hay, tiene que salir más barata que suelto.
 */
function nextHint(
  lines: readonly PromoLine[],
  left: readonly number[],
  rules: readonly { rule: PromoRule; size: number; groupOrders: PromoGroup[][] }[],
): string | null {
  let best: { rule: PromoRule; saving: number } | null = null;
  for (const { rule, size, groupOrders } of rules) {
    const pick = fill(lines, left, groupOrders);
    if (size - pick.units !== 1 || !pick.units) continue;
    // En un combo, lo que falta es otra cosa: basta con que lo que ya hay cueste menos.
    const single = rule.groups.length === 1;
    const saving = single ? (pick.cents / pick.units) * size - rule.priceCents : rule.priceCents - pick.cents;
    if (saving <= 0) continue;
    if (!best || (single && saving > best.saving)) best = { rule, saving: single ? saving : 0 };
  }
  if (!best) return null;
  return best.rule.groups.length === 1 ? `Agrega 1 más: ${best.rule.name}` : `Te falta 1 para el combo: ${best.rule.name}`;
}
