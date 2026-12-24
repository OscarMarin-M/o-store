/** Hoy en La Paz, AAAA-MM-DD. */
export function todayInLaPaz(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(now);
}
