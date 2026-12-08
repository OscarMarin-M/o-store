import { config } from 'dotenv';
import { resolve } from 'node:path';

config({ path: resolve(__dirname, '../../.env') });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta ${name} en .env`);
  return value;
}

export const env = {
  supabaseUrl: required('SUPABASE_URL').replace(/\/$/, ''),
  publishableKey: required('SUPABASE_PUBLISHABLE_KEY'),
  secretKey: required('SUPABASE_SECRET_KEY'),
  adminUrl: process.env['E2E_ADMIN_URL'] ?? 'http://localhost:4200',
  apiUrl: process.env['E2E_API_URL'] ?? 'http://localhost:3000/api',
  /** Tienda pública: <slug>.localhost:4300 la elige por el dominio. */
  storeUrl: (slug: string) => `http://${slug}.localhost:${process.env['E2E_STORE_PORT'] ?? '4300'}`,
  /** Sin E2E_ESCRIBIR=1 se saltan las pruebas que crean productos y pedidos. */
  canWrite: process.env['E2E_ESCRIBIR'] === '1',
};

/** Cuentas de prueba (creadas con la API de administración de Supabase; sin contraseña aquí). */
export const ACCOUNTS = {
  ownerPrueba: process.env['E2E_DUENO_PRUEBA'] ?? 'dueno.prueba@o-stores.test',
  ownerTcg: process.env['E2E_DUENO_TCG'] ?? 'dueno.tcg@o-stores.test',
  staffTcg: process.env['E2E_PERSONAL_TCG'] ?? 'personal.tcg@o-stores.test',
  /** Opcional: el super_admin. Sin él se saltan las pruebas de Plataforma. */
  superAdmin: process.env['E2E_SUPER_ADMIN'] ?? '',
} as const;

export type Account = keyof typeof ACCOUNTS;

/** Tiendas de prueba: en `prueba` se escribe; O-store (`poleras`) solo se lee. */
export const STORES = { prueba: 'prueba', tcg: 'tcg', ostore: 'poleras' } as const;

/**
 * Petición a la tienda sin navegador. Node no resuelve <slug>.localhost (Edge sí), así que va a
 * localhost con la cabecera Host de la tienda, que es lo que la tienda usa para elegirse.
 */
export async function storeFetch(
  slug: string,
  path: string,
): Promise<{ status: number; headers: Record<string, string>; text: string }> {
  const { request } = await import('node:http');
  const port = process.env['E2E_STORE_PORT'] ?? '4300';
  return new Promise((resolvePromise, reject) => {
    const req = request({ host: 'localhost', port, path, headers: { Host: `${slug}.localhost:${port}` } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () =>
        resolvePromise({ status: res.statusCode ?? 0, headers: res.headers as Record<string, string>, text }),
      );
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`Tiempo agotado: ${path}`)));
    req.end();
  });
}
