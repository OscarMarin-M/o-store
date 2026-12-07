import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CursorPage, ProductCardDto, PublicCategoryDto, PublicStoreDto } from '@o-stores/contracts';
import {
  SITEMAP_LIMIT,
  cleanHost,
  hostPort,
  isLocalHost,
  robotsTxt,
  sitemapXml,
  storeOrigin,
} from '@o-stores/storefront-core/store-urls';
import { FALLBACK_HOST } from './app/fallback-host';

const serverDistFolder = dirname(fileURLToPath(import.meta.url));
const browserDistFolder = resolve(serverDistFolder, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

/**
 * /api va a la API (en producción la tienda y la API pueden vivir en máquinas
 * distintas; en desarrollo lo resuelve el proxy del dev-server).
 */
const apiUrl = (process.env['API_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
app.use('/api', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string' && !['host', 'connection', 'content-length'].includes(key)) headers.set(key, value);
    }
    headers.set('x-forwarded-host', req.headers.host ?? '');
    // La API limita peticiones por IP: le pasamos la del cliente sumada a la cadena.
    const forwarded = req.headers['x-forwarded-for'];
    const client = req.socket.remoteAddress ?? '';
    headers.set('x-forwarded-for', forwarded ? `${forwarded}, ${client}` : client);
    const upstream = await fetch(`${apiUrl}${req.originalUrl}`, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : new Uint8Array(req.body as Buffer),
    });
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      if (!['content-encoding', 'transfer-encoding', 'connection'].includes(key)) res.setHeader(key, value);
    });
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.status(502).json({ statusCode: 502, code: 'bad_gateway', message: 'La tienda no pudo conectar con el servidor' });
  }
});

// ---- Buscadores: robots.txt, sitemap.xml y dominio principal ----

type Req = express.Request;

/** La tienda de un host, guardada un minuto (cada visita a una página la necesita). */
const resolved = new Map<string, { at: number; store: PublicStoreDto | null }>();
async function resolveStore(host: string): Promise<PublicStoreDto | null> {
  const hit = resolved.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.store;
  const response = await fetch(`${apiUrl}/api/public/stores/resolve?host=${encodeURIComponent(host)}`);
  if (!response.ok && response.status !== 404) throw new Error(`resolve ${response.status}`);
  const store = response.ok ? ((await response.json()) as PublicStoreDto) : null;
  resolved.set(host, { at: Date.now(), store });
  return store;
}

const requestHost = (req: Req) => cleanHost((req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host);
const storeFor = (req: Req) => resolveStore(isLocalHost(requestHost(req)) ? FALLBACK_HOST : requestHost(req));
const originFor = (req: Req, store: PublicStoreDto) =>
  storeOrigin(store.primaryDomain, (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol, hostPort(req.headers.host));

async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return (await response.json()) as T;
}

/** Rutas de la tienda para el sitemap, guardadas 15 minutos por tienda (sin el dominio). */
const sitemaps = new Map<string, { at: number; paths: string[] }>();
async function sitemapPaths(storeId: string): Promise<string[]> {
  const hit = sitemaps.get(storeId);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.paths;
  const base = `/api/public/stores/${storeId}`;
  const categories = await apiGet<PublicCategoryDto[]>(`${base}/categories`);
  const paths = ['/', '/productos', ...categories.filter((c) => c.productCount > 0).map((c) => `/categoria/${c.slug}`)];
  let cursor: string | null = null;
  do {
    const query = `limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page: CursorPage<ProductCardDto> = await apiGet(`${base}/products?${query}`);
    paths.push(...page.items.map((p) => `/producto/${p.slug}`));
    cursor = page.nextCursor;
  } while (cursor && paths.length < SITEMAP_LIMIT);
  sitemaps.set(storeId, { at: Date.now(), paths });
  return paths;
}

app.get('/robots.txt', async (req, res) => {
  const store = await storeFor(req).catch(() => null);
  if (!store) return void res.status(404).type('text/plain').send('');
  res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt(originFor(req, store)));
});

app.get('/sitemap.xml', async (req, res) => {
  try {
    const store = await storeFor(req);
    if (!store) return void res.status(404).type('text/plain').send('');
    const origin = originFor(req, store);
    const paths = await sitemapPaths(store.id);
    res.type('application/xml').set('Cache-Control', 'public, max-age=900').send(sitemapXml(paths.map((p) => origin + p)));
  } catch {
    res.status(503).set('Retry-After', '300').type('text/plain').send('');
  }
});

/**
 * Una tienda vive en un solo dominio: quien entra por otro (el subdominio
 * cuando hay dominio propio) va al principal. 302 y no 301: el principal puede
 * cambiar y el navegador guarda los 301 para siempre. En localhost no se aplica.
 */
async function toPrimaryDomain(req: Req, res: express.Response): Promise<boolean> {
  const host = requestHost(req);
  if (isLocalHost(host) || !['GET', 'HEAD'].includes(req.method)) return false;
  const store = await resolveStore(host).catch(() => null);
  if (!store || store.primaryDomain === host) return false;
  res.redirect(302, originFor(req, store) + req.originalUrl);
  return true;
}

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use('/**', async (req, res, next) => {
  if (await toPrimaryDomain(req, res)) return;
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4300;
  app.listen(port, () => {
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
