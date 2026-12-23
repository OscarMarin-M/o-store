/*
 * Arranca la API y la tienda ya compiladas (dist/) con datos de mentira y comprueba que
 * responden. Encuentra lo que ni las pruebas ni la compilación ven: un servicio sin registrar
 * en su módulo, un paquete que falta o una variable nueva sin valor por defecto.
 * No necesita base de datos ni claves: la API debe arrancar aunque Supabase no responda.
 *
 *   npx nx run-many -t build && node tools/ci/arranque.mjs
 */
import { spawn } from 'node:child_process';

const API = 3990;
const STORE = 3991;
const WAIT_MS = 40_000;

/** Nada escucha en el puerto 9: cualquier conexión falla al momento. */
const fake = {
  SUPABASE_URL: 'http://127.0.0.1:9',
  SUPABASE_PUBLISHABLE_KEY: 'de-mentira',
  SUPABASE_SECRET_KEY: 'de-mentira',
  DATABASE_URL: 'postgres://nadie:nada@127.0.0.1:9/nada',
};

const running = [];

function start(name, file, env) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env } });
  const app = { name, log: '', exited: null };
  child.stdout.on('data', (d) => (app.log += d));
  child.stderr.on('data', (d) => (app.log += d));
  child.on('exit', (code) => (app.exited = code));
  running.push({ app, child });
  return app;
}

/** Pide la dirección hasta que responde como se espera, o explica por qué no. */
async function check(app, url, ok) {
  const until = Date.now() + WAIT_MS;
  let last = 'sin respuesta';
  while (Date.now() < until && app.exited === null) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: 'manual' });
      const body = await response.text();
      if (ok(response, body)) return console.log(`${app.name}: responde (${response.status}) en ${new URL(url).pathname}`);
      last = `${response.status} ${body.slice(0, 200)}`;
    } catch (error) {
      last = String(error.cause?.code ?? error.message);
    }
    await new Promise((next) => setTimeout(next, 300));
  }
  const why = app.exited === null ? `no respondió bien (${last})` : `se cerró al arrancar (código ${app.exited})`;
  throw new Error(`${app.name} ${why}\n--- lo que dijo ---\n${app.log.slice(-4_000)}`);
}

try {
  const api = start('API', 'dist/apps/api/main.js', { ...fake, PORT: String(API) });
  const store = start('Tienda', 'dist/apps/store-poleras/server/server.mjs', {
    PORT: String(STORE),
    API_URL: `http://127.0.0.1:${API}`,
    NG_ALLOWED_HOSTS: 'localhost',
  });
  await check(api, `http://127.0.0.1:${API}/api/health`, (r) => r.status === 200);
  // Sin base no hay tienda que mostrar, pero la página sale pintada por el servidor.
  await check(store, `http://localhost:${STORE}/`, (r, body) => body.includes('ng-server-context'));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  for (const { child } of running) child.kill();
}
