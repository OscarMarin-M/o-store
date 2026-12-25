/*
 * Postgres local para las e2e: PGlite (Postgres de verdad, en memoria) atendiendo por la red
 * como un servidor normal, para que la API se conecte con su DATABASE_URL de siempre.
 *
 * PGlite tiene una sola sesión y la API abre varias conexiones, así que se turnan: cada lote de
 * mensajes va entero, y quien abre una transacción se queda con la sesión hasta cerrarla.
 */
import { createServer } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

/** Lo que Supabase trae hecho y las migraciones de `platform` dan por supuesto. */
const SUPABASE_BASE = `
  create schema extensions;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, last_sign_in_at timestamptz);
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
`;
/**
 * Último recurso si quien tiene la transacción espera a otra conexión: con una sola sesión se
 * bloquearían, así que esa otra pasa y se avisa. Lo que pasa corre dentro de la transacción ajena
 * (un error suyo la anula), por eso el plazo es largo: un equipo lento se para medio segundo sin más.
 */
const YIELD_MS = 5000;

export async function startPostgres(port) {
  const pg = new PGlite({ extensions: { pg_trgm, unaccent } });
  await pg.exec(SUPABASE_BASE);

  let owner = null;
  let busy = false;
  let lastUse = 0;
  const waiting = [];
  const pump = () => {
    if (busy || !waiting.length) return;
    const stuck = owner && Date.now() - lastUse > YIELD_MS;
    const i = owner ? waiting.findIndex((w) => w.client === owner || (stuck && !w.begins)) : 0;
    if (i < 0) return;
    const [job] = waiting.splice(i, 1);
    if (owner && job.client !== owner) console.warn(`Base local: una transacción lleva ${Date.now() - lastUse} ms sin avanzar; pasa otra consulta.`);
    busy = true;
    pg.execProtocolRaw(job.data)
      .then((out) => {
        // El último mensaje de cada lote es ReadyForQuery ('Z'): su último byte dice si sigue la transacción.
        const state = String.fromCharCode(out[out.length - 1]);
        if (!owner || owner === job.client) owner = state === 'I' ? null : job.client;
        job.done(Buffer.from(out));
      }, job.fail)
      .finally(() => {
        busy = false;
        lastUse = Date.now();
        pump();
      });
  };
  const timer = setInterval(pump, 100);
  const run = (client, data) =>
    new Promise((done, fail) => {
      waiting.push({ client, data, begins: /^\s*(begin|start transaction)/i.test(data.subarray(5, 40).toString()), done, fail });
      pump();
    });

  const server = createServer((socket) => {
    let input = Buffer.alloc(0);
    let batch = [];
    let ready = false;
    socket.setNoDelay(true);
    socket.on('error', () => undefined);
    socket.on('close', () => {
      if (owner === socket) void run(socket, simpleQuery('rollback')).catch(() => undefined);
    });
    socket.on('data', (chunk) => {
      input = Buffer.concat([input, chunk]);
      if (!ready) {
        if (input.length < 8 || input.length < input.readInt32BE(0)) return;
        const code = input.readInt32BE(4);
        input = input.subarray(input.readInt32BE(0));
        if (code === 80877103) return void socket.write('N'); // SSLRequest: sin TLS en local
        ready = true;
        socket.write(greeting());
      }
      while (input.length >= 5 && input.length >= 1 + input.readInt32BE(1)) {
        const size = 1 + input.readInt32BE(1);
        const type = String.fromCharCode(input[0]);
        batch.push(input.subarray(0, size));
        input = input.subarray(size);
        if (type === 'X') return void socket.end();
        if (type !== 'S' && type !== 'Q') continue;
        const data = Buffer.concat(batch);
        batch = [];
        run(socket, data).then(
          (out) => socket.write(out),
          (error) => socket.destroy(error),
        );
      }
    });
  });
  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done));
  return {
    /** Consulta directa, para preparar datos. */
    query: async (sql) => {
      while (owner || busy) await new Promise((r) => setTimeout(r, 20));
      return pg.exec(sql);
    },
    close: async () => {
      clearInterval(timer);
      server.close();
      await pg.close();
    },
  };
}

function message(type, body) {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

const simpleQuery = (sql) => message('Q', Buffer.from(`${sql}\0`));

/** Respuesta al saludo: sesión aceptada, sin contraseña. */
function greeting() {
  const params = { server_version: '17.0', client_encoding: 'UTF8', DateStyle: 'ISO, MDY', TimeZone: 'UTC', integer_datetimes: 'on', standard_conforming_strings: 'on' };
  return Buffer.concat([
    message('R', Buffer.alloc(4)),
    ...Object.entries(params).map(([k, v]) => message('S', Buffer.from(`${k}\0${v}\0`))),
    message('K', Buffer.alloc(8)),
    message('Z', Buffer.from('I')),
  ]);
}
