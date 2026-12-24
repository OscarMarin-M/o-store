/*
 * Lo justo de Supabase para las e2e locales: cuentas (enlace mágico, contraseña, sesión) y
 * Storage (subidas firmadas, lectura, borrado), con los archivos en memoria. Responde igual que
 * el de verdad en lo que usan la API, el admin y la tienda; no comprueba permisos de Storage.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

export async function startSupabase(port, { jwtSecret, users, onSignIn }) {
  const url = `http://localhost:${port}`;
  const files = new Map();
  const links = new Map();

  const token = (user) => {
    const now = Math.floor(Date.now() / 1000);
    const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: `${url}/auth/v1`, aud: 'authenticated', role: 'authenticated', sub: user.id, email: user.email, iat: now, exp: now + 43_200 })}`;
    return `${body}.${createHmac('sha256', jwtSecret).update(body).digest('base64url')}`;
  };
  const publicUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() });
  const session = async (u) => {
    await onSignIn(u);
    return { access_token: token(u), token_type: 'bearer', expires_in: 43_200, expires_at: Math.floor(Date.now() / 1000) + 43_200, refresh_token: u.id, user: publicUser(u) };
  };
  const byEmail = (email) => users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  const missing = { status: 400, json: { statusCode: '404', error: 'not_found', message: 'Object not found' } };

  async function auth(method, path, query, body) {
    if (path === '/admin/generate_link') {
      const user = byEmail(body.email);
      if (!user) return { status: 404, json: { code: 404, msg: 'User not found' } };
      const hash = randomBytes(16).toString('hex');
      links.set(hash, user);
      return { json: { ...publicUser(user), action_link: `${url}/auth/v1/verify?token=${hash}`, email_otp: '000000', hashed_token: hash, redirect_to: '', verification_type: 'magiclink' } };
    }
    if (path === '/verify') {
      const user = links.get(body.token_hash);
      return user ? { json: await session(user) } : { status: 403, json: { code: 403, msg: 'Token has expired or is invalid' } };
    }
    if (path === '/token') {
      const user = query.get('grant_type') === 'refresh_token' ? users.find((u) => u.id === body.refresh_token) : byEmail(body.email);
      return user ? { json: await session(user) } : { status: 400, json: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } };
    }
    if (path === '/logout') return { status: 204 };
    return { status: 404, json: { code: 404, msg: `Sin simular: ${method} ${path}` } };
  }

  function storage(method, path, body, type) {
    const parts = path.replace(/^\/object\//, '').split('/');
    const file = (key) => (files.has(key) ? { file: files.get(key) } : missing);
    if (parts[0] === 'upload' && parts[1] === 'sign') {
      const key = parts.slice(2).join('/');
      if (method === 'POST') return { json: { url: `/object/upload/sign/${key}?token=local` } };
      files.set(key, { body, type });
      return { json: { Key: key } };
    }
    if (parts[0] === 'sign') {
      const key = parts.slice(1).join('/');
      if (method === 'GET') return file(key);
      if (body.paths) {
        return { json: body.paths.map((p) => (files.has(`${key}/${p}`) ? { path: p, error: null, signedURL: `/object/sign/${key}/${p}?token=local` } : { path: p, error: 'Either the object does not exist or you do not have access to it', signedURL: null })) };
      }
      return files.has(key) ? { json: { signedURL: `/object/sign/${key}?token=local` } } : missing;
    }
    if (parts[0] === 'public' || parts[0] === 'authenticated') return file(parts.slice(1).join('/'));
    const key = parts.join('/');
    if (method === 'DELETE') {
      for (const p of body.prefixes ?? []) files.delete(`${key}/${p}`);
      return { json: [] };
    }
    if (method === 'GET') return file(key);
    files.set(key, { body, type });
    return { json: { Id: key, Key: key } };
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return void res.end();
    try {
      const { pathname, searchParams } = new URL(req.url, url);
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = Buffer.concat(chunks);
      let type = req.headers['content-type'] ?? 'application/octet-stream';
      const isUpload = /^\/storage\/v1\/object\//.test(pathname) && !/\/object\/sign\//.test(pathname) && ['POST', 'PUT'].includes(req.method);
      if (type.startsWith('multipart/form-data')) {
        const form = await new Response(body, { headers: { 'content-type': type } }).formData();
        const blob = [...form.values()].find((v) => typeof v !== 'string');
        body = Buffer.from(await blob.arrayBuffer());
        type = blob.type;
      } else if (!isUpload) body = body.length ? JSON.parse(body.toString()) : {};
      const path = decodeURIComponent(pathname);
      const out = path.startsWith('/auth/v1')
        ? await auth(req.method, path.slice(8), searchParams, body)
        : storage(req.method, path.slice('/storage/v1'.length), body, type);
      res.statusCode = out.status ?? 200;
      if (out.file) return void res.setHeader('Content-Type', out.file.type).end(out.file.body);
      if (out.json === undefined) return void res.end();
      res.setHeader('Content-Type', 'application/json').end(JSON.stringify(out.json));
    } catch (error) {
      res.statusCode = 500;
      res.end(JSON.stringify({ message: String(error) }));
    }
  });
  await new Promise((done, fail) => server.once('error', fail).listen(port, done));
  return { url, close: () => server.close() };
}
