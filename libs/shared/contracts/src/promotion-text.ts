// Sin zod: lo usan las tiendas y el admin. Importar con @o-stores/contracts/promotion-text.
import type { AppliedPromotionDto } from './promotions';

/** «2 poleras por Bs 180», o «2 veces 2 poleras por Bs 180» si se aplicó más de una vez. */
export function promotionLabel(p: Pick<AppliedPromotionDto, 'name' | 'times'>): string {
  return p.times > 1 ? `${p.times} veces ${p.name}` : p.name;
}

const day = new Intl.DateTimeFormat('es-BO', { timeZone: 'UTC', day: 'numeric', month: 'long' });

/** '2026-12-31' → «31 de diciembre». */
export function promotionDay(date: string): string {
  return day.format(new Date(`${date}T00:00:00Z`));
}
