import { TIME_ZONE } from '../../core/dates';

/*
 * Fechas de los reportes como texto AAAA-MM-DD (días de La Paz), igual que la API.
 * Se calculan a mediodía UTC para que ninguna zona horaria mueva el día.
 */

export type PeriodKey = '7d' | '30d' | 'mes' | 'mes-pasado' | 'ano' | 'rango';

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: '7d', label: '7 días' },
  { key: '30d', label: '30 días' },
  { key: 'mes', label: 'Este mes' },
  { key: 'mes-pasado', label: 'Mes pasado' },
  { key: 'ano', label: 'Este año' },
  { key: 'rango', label: 'Otras fechas' },
];

export const DEFAULT_PERIOD: PeriodKey = '30d';

export function isPeriodKey(value: string | null): value is PeriodKey {
  return PERIODS.some((p) => p.key === value);
}

export function isIsoDay(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** Hoy en La Paz. */
export function todayInLaPaz(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

function noon(day: string): Date {
  return new Date(`${day}T12:00:00Z`);
}

export function addDays(day: string, days: number): string {
  const d = noon(day);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Desde y hasta de un periodo con nombre, terminando hoy (o el mes pasado). */
export function periodRange(key: Exclude<PeriodKey, 'rango'>, today: string): { from: string; to: string } {
  switch (key) {
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'mes':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'mes-pasado': {
      const lastDay = addDays(`${today.slice(0, 7)}-01`, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case 'ano':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-BO', { ...options, timeZone: 'UTC' });
const dayMonthYear = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const dayMonth = fmt({ day: 'numeric', month: 'short' });
const weekdayLong = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const weekdayShort = fmt({ weekday: 'short' });
const monthYear = fmt({ month: 'long', year: 'numeric' });
const monthShort = fmt({ month: 'short' });

const weekdayDayMonth = fmt({ weekday: 'short', day: 'numeric', month: 'short' });

/** «Mar, 9 dic»: un día en una fila de tabla. */
export function dayLabel(day: string): string {
  const text = weekdayDayMonth.format(noon(day)).replace(/\./g, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** «3 nov – 2 dic 2026»; el año solo una vez si coincide. */
export function formatRange(from: string, to: string): string {
  if (from === to) return dayMonthYear.format(noon(from));
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${(sameYear ? dayMonth : dayMonthYear).format(noon(from))} – ${dayMonthYear.format(noon(to))}`;
}

/** Nombre completo de un tramo del gráfico: «lunes, 7 de diciembre de 2026» o «diciembre de 2026». */
export function periodName(period: string, granularity: 'day' | 'month'): string {
  const text = (granularity === 'day' ? weekdayLong : monthYear).format(noon(period));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Etiqueta corta del eje: «7», «1 dic», «ene 2027», «lun». */
export function axisLabel(period: string, granularity: 'day' | 'month' | 'weekday', first: boolean): string {
  const d = noon(period);
  if (granularity === 'weekday') return weekdayShort.format(d).replace('.', '');
  if (granularity === 'month') {
    const m = monthShort.format(d).replace('.', '');
    return first || period.slice(5, 7) === '01' ? `${m} ${period.slice(0, 4)}` : m;
  }
  return first || period.endsWith('-01') ? dayMonth.format(d).replace('.', '') : String(d.getUTCDate());
}
