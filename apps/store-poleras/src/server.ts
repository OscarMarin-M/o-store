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
import { storeSecurityHeaders, trustProxySetting } from '@o-stores/contracts/http-security';
import { storeLookup } from '@o-stores/storefront-core/store-lookup';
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
app.disable('x-powered-by');
app.set('trust proxy', trustProxySetting(process.env['TRUST_PROXY']));
// «*»: qué dominios valen no es una lista fija, lo dice la API (checkDomain). Angular
// avisa de ello una vez al arrancar; es lo esperado.
const angularApp = new AngularNodeAppEngine({ allowedHosts: ['*'], trustProxyHeaders: ['x-forwarded-proto'] });

type Req = express.Request;

app.use((req, res, next) => {
  res.set(storeSecurityHeaders(req.secure));
  next();
});

/** Dominio (y puerto) que escribió el visitante. El que diga un proxy solo cuenta si es de confianza. */
function publicHost(req: Req): string {
  const trusted = (app.get('trust proxy fn') as (ip: string, hop: number) => boolean)(req.socket.remoteAddress ?? '', 0);
  return (trusted && req.get('x-forwarded-host')) || (req.headers.host ?? '');
}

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
    headers.set('x-forwarded-host', publicHost(req));
    headers.set('x-forwarded-proto', req.protocol);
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

const resolveStore = storeLookup(async (host): Promise<PublicStoreDto | null> => {
  const url = `${apiUrl}/api/public/stores/resolve?host=${encodeURIComponent(host)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok && response.status !== 404) throw new Error(`resolve ${response.status}`);
  return response.ok ? ((await response.json()) as PublicStoreDto) : null;
});

const requestHost = (req: Req) => cleanHost(publicHost(req));
const storeFor = (req: Req) => resolveStore(isLocalHost(requestHost(req)) ? FALLBACK_HOST : requestHost(req));
const originFor = (req: Req, store: PublicStoreDto) =>
  storeOrigin(store.primaryDomain, req.protocol, hostPort(publicHost(req)));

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
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/** Dominio que no es de nadie (reservado, RFC 2606): con él, Angular pinta la página de tienda no encontrada. */
const NO_STORE = 'sin-tienda.invalid';

/**
 * Comprueba el dominio antes de pintar nada: Angular nunca ve uno que no sea de
 * una tienda. Además, una tienda vive en un solo dominio: quien entra por otro (el
 * subdominio cuando hay dominio propio) va al principal. 302 y no 301: el principal
 * puede cambiar y el navegador guarda los 301 para siempre. En localhost no se aplica.
 */
async function checkDomain(req: Req): Promise<{ host: string; status?: 404 | 503; redirect?: string }> {
  const host = requestHost(req);
  const port = hostPort(publicHost(req));
  const known = { host: port ? `${host}:${port}` : host };
  if (isLocalHost(host)) return { host: known.host || 'localhost' };
  try {
    const store = await resolveStore(host);
    if (!store) return { host: NO_STORE, status: 404 };
    const moved = store.primaryDomain !== host && ['GET', 'HEAD'].includes(req.method);
    return moved ? { ...known, redirect: originFor(req, store) + req.originalUrl } : known;
  } catch {
    // La API no responde y no conocemos el dominio: página de error, y que los buscadores vuelvan luego.
    return { host: NO_STORE, status: 503 };
  }
}

/** Lo demás lo pinta Angular, con el dominio y el protocolo ya comprobados como únicos datos de dirección. */
app.use('/**', async (req, res, next) => {
  try {
    const { host, status, redirect } = await checkDomain(req);
    if (redirect) return res.redirect(302, redirect);
    const protocol = req.protocol;
    // Con una cabecera de proxy que no espera (X-Forwarded-For), Angular deja de pintar en el servidor.
    for (const name of Object.keys(req.headers)) if (name.startsWith('x-forwarded-')) delete req.headers[name];
    req.headers.host = host;
    req.headers['x-forwarded-proto'] = protocol;
    const response = await angularApp.handle(req);
    if (!response) return next();
    await writeResponseToNodeResponse(status ? new Response(response.body, { status, headers: response.headers }) : response, res);
  } catch (error) {
    next(error);
  }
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
