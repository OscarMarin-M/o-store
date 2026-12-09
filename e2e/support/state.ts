import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from '@supabase/supabase-js';
import type { Account } from './env';

/** Lo que prepara global-setup para todas las pruebas (sesiones de una hora e ids de tiendas). */
export interface E2EState {
  /** Clave de localStorage donde supabase-js guarda la sesión: sb-<ref>-auth-token. */
  storageKey: string;
  sessions: Partial<Record<Account, Session>>;
  storeIds: Record<string, string>;
}

export const STATE_FILE = resolve(__dirname, '../../tmp/e2e/state.json');

let cached: E2EState | undefined;

export function state(): E2EState {
  cached ??= JSON.parse(readFileSync(STATE_FILE, 'utf8')) as E2EState;
  return cached;
}

export function session(account: Account): Session {
  const s = state().sessions[account];
  if (!s) throw new Error(`No hay sesión para ${account}`);
  return s;
}

export function storeId(slug: string): string {
  const id = state().storeIds[slug];
  if (!id) throw new Error(`No se encontró la tienda ${slug} (¿existe y está habilitada?)`);
  return id;
}
