import { sql } from 'kysely';

/*
 * El mismo teléfono se escribe de muchas formas: 71234567, 7123-4567, +591 71234567. Se
 * compara por sus últimos 8 dígitos (los de un número boliviano), igual que hace Ota.
 */

/** Últimos 8 dígitos de un teléfono; null si no hay número suficiente para compararlo. */
export function phoneTail(phone: string | null | undefined): string | null {
  const tail = (phone ?? '').replace(/\D/g, '').slice(-8);
  return tail.length >= 7 ? tail : null;
}

/** Lo mismo en SQL, para comparar una columna con `phoneTail`. */
export const phoneTailOf = (column: string) => sql<string>`right(regexp_replace(coalesce(${sql.ref(column)}, ''), '\\D', '', 'g'), 8)`;
