import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { ACCOUNTS, STORES, env, storeFetch, type Account } from './env';
import { STATE_FILE, type E2EState } from './state';

/**
 * Antes de las pruebas: comprueba que los servidores responden, abre una sesión por cuenta de prueba
 * (enlace mágico generado con la clave de servicio, sin enviar correo) y busca los ids de las tiendas.
 */
export default async function globalSetup(): Promise<void> {
  await expectUp(`${env.apiUrl}/health`, 'La API no responde: abre `npx nx serve admin`');
  await expectUp(env.adminUrl, 'El admin no responde: abre `npx nx serve admin`');
  const shop = await storeFetch(STORES.ostore, '/').catch(() => ({ status: 0 }));
  if (shop.status !== 200) throw new Error('La tienda no responde: abre `npx nx serve store-poleras` (puerto 4300)');

  const admin = createClient(env.supabaseUrl, env.secretKey, { auth: { persistSession: false } });
  const sessions: E2EState['sessions'] = {};
  for (const [account, email] of Object.entries(ACCOUNTS) as [Account, string][]) {
    if (email) sessions[account] = await signIn(admin, email);
  }

  const storeIds: Record<string, string> = {};
  for (const slug of Object.values(STORES)) {
    const res = await fetch(`${env.apiUrl}/public/stores/resolve?host=${slug}.localhost`);
    if (res.ok) storeIds[slug] = ((await res.json()) as { id: string }).id;
  }

  const ref = new URL(env.supabaseUrl).hostname.split('.')[0];
  const state: E2EState = { storageKey: `sb-${ref}-auth-token`, sessions, storeIds };
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state));
}

async function expectUp(url: string, message: string): Promise<void> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (res.status < 500) return;
  } catch {
    // cae al error de abajo
  }
  throw new Error(`${message} (${url})`);
}

async function signIn(admin: SupabaseClient, email: string): Promise<Session> {
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (link.error) throw new Error(`No se pudo generar la sesión de ${email}: ${link.error.message}`);
  const anon = createClient(env.supabaseUrl, env.publishableKey, { auth: { persistSession: false } });
  const { data, error } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties.hashed_token });
  if (error || !data.session) throw new Error(`No se pudo abrir la sesión de ${email}: ${error?.message}`);
  return data.session;
}
