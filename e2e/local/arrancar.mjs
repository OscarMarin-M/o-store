/*
 * Todo O-stores en este equipo y sin Supabase: base en memoria, cuentas y archivos simulados, y
 * la API, el admin y la tienda ya compilados. Cada vez empieza de cero, con las migraciones del
 * repositorio aplicadas, así que sirve para probar algo cuya migración aún no está en Supabase.
 *
 *   npm run e2e:local                  compila y pasa todas las e2e, también las que escriben
 *   npm run e2e:local -- compra        solo un archivo (lo que sigue a -- va a Playwright)
 *   npm run e2e:local -- --abrir       lo deja abierto para usarlo a mano (Ctrl+C para cerrar)
 *   npm run e2e:local -- --sin-compilar
 */
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { startPostgres } from './postgres.mjs';
import { startSupabase } from './supabase.mjs';

process.chdir(resolve(import.meta.dirname, '../..'));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name) && !!args.splice(args.indexOf(name), 1);
const keepOpen = flag('--abrir');
const skipBuild = flag('--sin-compilar');

const PORT = { api: 3900, admin: 3901, store: 3902, supabase: 3903, db: 3904 };
const JWT_SECRET = 'solo-para-las-e2e-locales-no-es-una-clave-real';
const USERS = {
  superAdmin: 'admin@o-stores.test',
  ownerPrueba: 'dueno.prueba@o-stores.test',
  ownerTcg: 'dueno.tcg@o-stores.test',
  staffTcg: 'personal.tcg@o-stores.test',
  ownerOstore: 'dueno.poleras@o-stores.test',
};
const users = Object.values(USERS).map((email, i) => ({ id: `00000000-0000-4000-8000-00000000000${i + 1}`, email }));

const env = {
  ...process.env,
  SUPABASE_URL: `http://localhost:${PORT.supabase}`,
  SUPABASE_PUBLISHABLE_KEY: 'local-publicable',
  SUPABASE_SECRET_KEY: 'local-secreta',
  SUPABASE_JWT_SECRET: JWT_SECRET,
  DATABASE_URL: `postgres://local:local@127.0.0.1:${PORT.db}/postgres`,
  PLATFORM_DOMAIN: 'localhost',
  PLATFORM_WHATSAPP: '70000000',
  STOREFRONT_DEV_PORT: String(PORT.store),
  // Nada escucha ahí: el Ota de desarrollo no se entera de estos pedidos.
  ASSISTANT_URL: 'http://127.0.0.1:9/api',
  ASSISTANT_PUBLIC_URL: '',
};
const E2E_ENV = {
  ...env,
  E2E_ESCRIBIR: '1',
  E2E_ADMIN_URL: `http://localhost:${PORT.admin}`,
  E2E_API_URL: `http://localhost:${PORT.api}/api`,
  E2E_STORE_PORT: String(PORT.store),
  E2E_SUPER_ADMIN: USERS.superAdmin,
  E2E_DUENO_PRUEBA: USERS.ownerPrueba,
  E2E_DUENO_TCG: USERS.ownerTcg,
  E2E_PERSONAL_TCG: USERS.staffTcg,
};
const LOGS = 'tmp/e2e/local';
mkdirSync(LOGS, { recursive: true });

const children = [];
const closers = [];
let exitCode = 1;
let cachedToken;

try {
  if (!skipBuild) run('npx', ['nx', 'run-many', '-t', 'build', '-p', 'api,admin,store-poleras'], { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true' });

  const db = await startPostgres(PORT.db);
  closers.push(db.close);
  await db.query(users.map((u) => `insert into auth.users (id, email) values ('${u.id}', '${u.email}');`).join('\n'));
  const supabase = await startSupabase(PORT.supabase, {
    jwtSecret: JWT_SECRET,
    users,
    onSignIn: (u) => db.query(`update auth.users set last_sign_in_at = now() where id = '${u.id}'`),
  });
  closers.push(supabase.close);

  await cli('--migrate');
  await cli('--grant-super-admin', USERS.superAdmin);
  start('api', ['dist/apps/api/main.js'], { ...env, PORT: String(PORT.api) });
  await up(`http://localhost:${PORT.api}/api/health`, 'api');
  await createStores();
  await cli('--seed-demo', 'poleras');
  await cli('--seed-ostore', 'poleras');
  await cli('--prepare-photos', 'poleras');

  start('tienda', ['dist/apps/store-poleras/server/server.mjs'], { ...process.env, PORT: String(PORT.store), API_URL: `http://localhost:${PORT.api}` });
  closers.push(await serveAdmin());
  await up(`http://localhost:${PORT.store}/`, 'tienda');

  if (keepOpen) {
    console.log(`\nAdmin   http://localhost:${PORT.admin}   (cualquier contraseña; correos: ${Object.values(USERS).join(', ')})`);
    console.log(`Tiendas http://poleras.localhost:${PORT.store}  http://prueba.localhost:${PORT.store}\nCtrl+C para cerrar: los datos se borran.\n`);
    await new Promise((done) => process.once('SIGINT', done));
    exitCode = 0;
  } else {
    exitCode = await wait(spawn('npx', ['playwright', 'test', '-c', 'e2e/playwright.config.ts', ...(args.some((a) => a.startsWith('--workers')) ? [] : ['--workers=4']), ...args], { stdio: 'inherit', shell: true, env: E2E_ENV }));
  }
} catch (error) {
  console.error(error.message);
} finally {
  for (const child of children) child.kill();
  for (const close of closers.reverse()) await close();
  process.exit(exitCode);
}

/** Las tres tiendas de prueba, con su equipo, como las de desarrollo. */
async function createStores() {
  const call = async (method, path, body) => {
    const res = await fetch(`http://localhost:${PORT.api}/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${await superAdminToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
  const stores = [
    { name: 'O-store', slug: 'poleras', modules: ['apparel'], team: [[USERS.ownerOstore, 'store_owner']] },
    { name: 'Cartas TCG', slug: 'tcg', modules: ['tcg'], team: [[USERS.ownerTcg, 'store_owner'], [USERS.staffTcg, 'store_staff']] },
    { name: 'Tienda Prueba', slug: 'prueba', modules: [], team: [[USERS.ownerPrueba, 'store_owner']] },
  ];
  for (const { team, ...store } of stores) {
    const { id } = await call('POST', 'stores', store);
    await call('PUT', `stores/${id}/features`, { features: ['team'] });
    for (const [email, role] of team) await call('POST', `stores/${id}/members`, { email, role });
  }
}

async function superAdminToken() {
  cachedToken ??= fetch(`http://localhost:${PORT.supabase}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    body: JSON.stringify({ email: USERS.superAdmin, password: 'x' }),
  }).then((r) => r.json());
  return (await cachedToken).access_token;
}

/** El admin compilado, con /api hacia la API (como hará el servidor de producción). */
async function serveAdmin() {
  const root = resolve('dist/apps/admin/browser');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      const upstream = request({ host: 'localhost', port: PORT.api, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      upstream.on('error', () => res.writeHead(502).end());
      return void req.pipe(upstream);
    }
    const path = join(root, decodeURIComponent(req.url.split('?')[0]));
    const file = path.startsWith(root) && existsSync(path) && statSync(path).isFile() ? path : join(root, 'index.html');
    res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
    createReadStream(file).pipe(res);
  });
  await new Promise((done, fail) => server.once('error', fail).listen(PORT.admin, done));
  return () => server.close();
}

function start(name, file, childEnv) {
  const log = openSync(join(LOGS, `${name}.log`), 'w');
  const child = spawn(process.execPath, file, { env: childEnv, stdio: ['ignore', log, log] });
  child.on('exit', (code) => code && console.error(`${name} se cerró (${code}); mira ${LOGS}/${name}.log`));
  children.push(child);
}

async function cli(...command) {
  const code = await wait(spawn(process.execPath, ['dist/apps/api/main.js', ...command], { env, stdio: ['ignore', 'ignore', 'inherit'] }));
  if (code) throw new Error(`Falló ${command.join(' ')}`);
}

function run(command, commandArgs, childEnv) {
  const { status } = spawnSync(command, commandArgs, { stdio: ['ignore', 'ignore', 'inherit'], shell: true, env: childEnv });
  if (status) throw new Error(`Falló ${command} ${commandArgs.join(' ')}`);
}

function wait(child) {
  return new Promise((done) => child.on('exit', (code) => done(code ?? 1)));
}

async function up(url, name) {
  for (let i = 0; i < 150; i++) {
    const ok = await fetch(url).then((r) => r.status < 500, () => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${name} no responde; mira ${LOGS}/${name}.log`);
}
