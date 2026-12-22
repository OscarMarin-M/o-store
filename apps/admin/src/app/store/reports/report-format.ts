import { formatMoney } from '../../core/money';

export interface ChangeText {
  icon: 'trending_up' | 'trending_down' | 'trending_flat';
  text: string;
}

const percent = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 });

/** «+12 % frente a la semana anterior»; null si no hay nada con qué comparar. */
export function changeText(current: number, previous: number, against: string): ChangeText | null {
  if (!previous) return current ? { icon: 'trending_up', text: `Sin ventas ${against}` } : null;
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return { icon: 'trending_flat', text: `Igual que ${against}` };
  return {
    icon: change > 0 ? 'trending_up' : 'trending_down',
    // «frente a el periodo anterior» → «frente al periodo anterior».
    text: `${change > 0 ? '+' : '−'}${percent.format(Math.abs(change))} % frente a ${against}`.replace(/ a el /, ' al '),
  };
}

const thousands = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 1 });

/** Eje de importes: «Bs 0», «Bs 1,2 mil». */
export function axisMoney(value: number): string {
  return value < 1000 ? formatMoney(value, 'BOB').replace(/[,.]00$/, '') : `Bs ${thousands.format(value / 1000)} mil`;
}

/** Parte de un total en %, para la barra de proporción. */
export function share(value: number, total: number): number {
  return total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
}
