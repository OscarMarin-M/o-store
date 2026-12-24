/**
 * Fechas del admin, siempre en hora de Bolivia (America/La_Paz), aunque el
 * navegador esté en otra zona: un pedido de las 23:30 en La Paz es de ese día.
 */
export const TIME_ZONE = 'America/La_Paz';

/** Hoy en La Paz, AAAA-MM-DD. */
export function todayInLaPaz(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

const day = new Intl.DateTimeFormat('es-BO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: TIME_ZONE,
});

/** "2026-11-17T22:10:00Z" -> "17 nov 2026" */
export function formatDay(iso: string): string {
  return day.format(new Date(iso));
}

/** Un día suelto: "2026-12-20" -> "20 dic 2026" (al mediodía, para que ninguna zona horaria lo mueva). */
export function formatDate(day: string): string {
  return formatDay(`${day}T12:00:00Z`);
}

const longDay = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', timeZone: TIME_ZONE });

/** Un día suelto dentro de una frase: "2026-12-20" -> "20 de diciembre". */
export function formatLongDate(day: string): string {
  return longDay.format(new Date(`${day}T12:00:00Z`));
}

const dateTime = new Intl.DateTimeFormat('es-BO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TIME_ZONE,
});

/** "2026-11-17T22:10:00Z" -> "17 nov 2026, 18:10" (hora de La Paz) */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}
