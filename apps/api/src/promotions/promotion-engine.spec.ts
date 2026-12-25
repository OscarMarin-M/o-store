import { describe, expect, it } from 'vitest';
import { applyPromotions, fits, type PromoGroup, type PromoLine, type PromoRule } from './promotion-engine';

const line = (productId: string, bs: number, quantity = 1, categoryIds: string[] = []): PromoLine => ({ productId, unitCents: bs * 100, quantity, categoryIds });
const group = (quantity: number, targets: { products?: string[]; categories?: string[] } | 'all'): PromoGroup => ({
  quantity,
  all: targets === 'all',
  productIds: new Set(targets === 'all' ? [] : targets.products),
  categoryIds: new Set(targets === 'all' ? [] : targets.categories),
});
const rule = (id: string, bs: number, ...groups: PromoGroup[]): PromoRule => ({ id, name: id, priceCents: bs * 100, groups });

const two = rule('2 poleras por Bs 180', 180, group(2, { categories: ['poleras'] }));
const three = rule('3 poleras por Bs 255', 255, group(3, { categories: ['poleras'] }));
const combo = rule('Polera + sudadera por Bs 250', 250, group(1, { categories: ['poleras'] }), group(1, { categories: ['sudaderas'] }));
const polera = (id: string, n = 1, bs = 100) => line(id, bs, n, ['poleras']);
const sudadera = (id: string, n = 1, bs = 200) => line(id, bs, n, ['sudaderas']);

describe('applyPromotions', () => {
  it('mezcla diseños y se repite cada vez que alcanza', () => {
    expect(applyPromotions([polera('kitsune'), polera('luna')], [two])).toEqual({
      applied: [{ id: two.id, name: two.name, times: 1, saving: 20 }],
      discount: 20,
      hint: null,
    });
    const five = applyPromotions([polera('kitsune', 3), polera('luna', 2)], [two]);
    expect(five.applied[0]).toMatchObject({ times: 2, saving: 40 });
    expect(five.hint).toBe('Agrega 1 más: 2 poleras por Bs 180');
  });

  it('con una sola unidad avisa lo que falta, sin descontar', () => {
    expect(applyPromotions([polera('kitsune')], [two])).toEqual({ applied: [], discount: 0, hint: 'Agrega 1 más: 2 poleras por Bs 180' });
    expect(applyPromotions([sudadera('nube')], [two]).hint).toBeNull();
    expect(applyPromotions([sudadera('nube')], [combo]).hint).toBe('Te falta 1 para el combo: Polera + sudadera por Bs 250');
  });

  it('nunca aplica ni sugiere algo que sale más caro que suelto', () => {
    expect(applyPromotions([polera('oferta', 2, 80)], [two])).toEqual({ applied: [], discount: 0, hint: null });
    expect(applyPromotions([polera('oferta', 1, 80)], [two]).hint).toBeNull();
  });

  it('combo: una pieza de cada grupo', () => {
    expect(applyPromotions([polera('kitsune'), sudadera('nube')], [combo])).toMatchObject({ discount: 50 });
    expect(applyPromotions([polera('kitsune', 2)], [combo]).discount).toBe(0);
  });

  it('elige primero la que más ahorra y cada unidad cuenta una vez', () => {
    // 3 por 255 ahorra 45; las otras 2, 20. La sudadera ya no tiene polera para el combo.
    const quote = applyPromotions([polera('kitsune', 5)], [two, three]);
    expect(quote.applied.map((a) => [a.id, a.times])).toEqual([[three.id, 1], [two.id, 1]]);
    expect(quote.discount).toBe(65);
    expect(applyPromotions([polera('kitsune', 2), sudadera('nube')], [two, combo]).applied).toEqual([
      { id: combo.id, name: combo.name, times: 1, saving: 50 },
    ]);
  });

  it('un producto que sirve para dos piezas no bloquea el combo', () => {
    const any = rule('Lo que quieras + sudadera por Bs 250', 250, group(1, 'all'), group(1, { categories: ['sudaderas'] }));
    // Llenar primero «lo que quieras» con la sudadera (la más cara) dejaría el combo sin armar.
    expect(applyPromotions([sudadera('nube'), polera('kitsune')], [any]).discount).toBe(50);
  });

  it('un grupo sin nada elegido no vale para ningún producto', () => {
    expect(applyPromotions([polera('kitsune', 4)], [rule('vacía', 1, group(2, {}))]).discount).toBe(0);
  });

  it('con carritos al azar: suma exacta, sin gastar unidades de más y sin depender del orden', () => {
    let seed = Number(process.env['SEED'] ?? 7);
    const random = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n | 0;
    const rules = [two, three, combo, rule('4 lo que sea por Bs 300', 300, group(4, 'all'))];
    for (let round = 0; round < 1500; round++) {
      const lines = Array.from({ length: 1 + random(5) }, (_, i) =>
        random(2) ? polera(`p${i}`, 1 + random(6), 70 + random(60)) : sudadera(`s${i}`, 1 + random(4), 150 + random(100)),
      );
      const quote = applyPromotions(lines, rules);
      const subtotal = lines.reduce((sum, l) => sum + l.unitCents * l.quantity, 0) / 100;
      const units = lines.reduce((n, l) => n + l.quantity, 0);
      const used = quote.applied.reduce((n, a) => n + a.times * (rules.find((r) => r.id === a.id)?.groups.reduce((x, g) => x + g.quantity, 0) ?? 0), 0);
      const paid = quote.applied.reduce((sum, a) => sum + a.times * (rules.find((r) => r.id === a.id)?.priceCents ?? 0), 0) / 100;
      expect(used).toBeLessThanOrEqual(units);
      expect(quote.applied.every((a) => a.saving > 0)).toBe(true);
      expect(Math.round(quote.applied.reduce((s, a) => s + a.saving, 0) * 100)).toBe(Math.round(quote.discount * 100));
      // Lo que paga es al menos el precio de las promociones que usó.
      expect(subtotal - quote.discount).toBeGreaterThanOrEqual(paid - 1e-9);
      expect(applyPromotions([...lines].reverse(), rules)).toEqual(quote);
    }
  });

  it('un carrito lleno con todas las promociones posibles se calcula al instante', () => {
    const lines = Array.from({ length: 100 }, (_, i) => polera(`p${i}`, 10, 100 + (i % 7)));
    const rules = Array.from({ length: 50 }, (_, i) => rule(`r${i}`, 150 + i, group(1, 'all'), group(1, { categories: ['poleras'] })));
    const start = performance.now();
    expect(applyPromotions(lines, rules).applied.length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('fits', () => {
  it('por producto, por categoría o cualquiera', () => {
    expect(fits(group(1, 'all'), line('x', 1))).toBe(true);
    expect(fits(group(1, { products: ['x'] }), line('x', 1))).toBe(true);
    expect(fits(group(1, { categories: ['c'] }), line('x', 1, 1, ['hija', 'c']))).toBe(true);
    expect(fits(group(1, { categories: ['c'] }), line('x', 1, 1, ['otra']))).toBe(false);
  });
});
