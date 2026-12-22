import { Logger } from '@nestjs/common';
import { X509Certificate } from 'node:crypto';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, poolConfig } from './database.service';
import { SUPABASE_ROOT_CA } from './supabase-ca';

const REMOTE = 'postgresql://postgres.ref:clave@aws-1-us-east-1.pooler.supabase.com:5432/postgres';

describe('conexión a Postgres', () => {
  it('guarda la CA raíz de Supabase sin alterar', () => {
    const ca = new X509Certificate(SUPABASE_ROOT_CA);
    expect(ca.ca).toBe(true);
    expect(ca.fingerprint256).toBe(
      '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
    );
  });

  it('valida el certificado fuera de localhost', () => {
    const ssl = poolConfig(REMOTE).ssl as { ca: string[]; rejectUnauthorized: boolean };
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.ca).toContain(SUPABASE_ROOT_CA);
    // También las CA públicas, por si una tienda vive en otro proveedor (db_url).
    expect(ssl.ca.length).toBeGreaterThan(100);
  });

  it('quita sslmode y demás ssl* de la URL para que no apaguen la validación', () => {
    const config = poolConfig(`${REMOTE}?sslmode=no-verify&sslrootcert=x&application_name=api`);
    expect(config.connectionString).not.toContain('ssl');
    expect(config.connectionString).toContain('application_name=api');
  });

  it('no usa TLS con una base local', () => {
    expect(poolConfig('postgresql://postgres:x@localhost:5432/postgres').ssl).toBeUndefined();
  });
});

/** Mensaje del protocolo de Postgres: letra, longitud y contenido. */
const message = (type: string, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message('Z', Buffer.from('I'));

/*
 * Un Postgres de mentira que acepta la conexión y la corta cuando se le pide. Si nadie
 * escuchara el evento `error`, la prueba fallaría con un error sin capturar: en la API
 * eso cierra el proceso.
 */
describe('cortes de red con Postgres', () => {
  let server: Server;
  let onQuery: 'answer' | 'cut' = 'answer';
  let cutAll: () => void;
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  beforeEach(async () => {
    onQuery = 'answer';
    const sockets = new Set<import('node:net').Socket>();
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.write(Buffer.concat([message('R', Buffer.alloc(4)), READY]));
        socket.on('data', () => (onQuery === 'cut' ? socket.destroy() : socket.write(Buffer.concat([message('I'), READY]))));
      });
    });
    cutAll = () => sockets.forEach((s) => s.destroy());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    warn.mockClear();
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  const pool = () => createPool(poolConfig(`postgresql://x@127.0.0.1:${(server.address() as AddressInfo).port}/x`));

  it('una conexión libre que se corta no cierra la API y la siguiente consulta abre otra', async () => {
    const p = pool();
    await p.query('');
    cutAll();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(p.totalCount).toBe(0);
    await expect(p.query('')).resolves.toBeDefined();
    await p.end();
  });

  it('una conexión en uso que se corta solo hace fallar su consulta', async () => {
    const p = pool();
    const client = await p.connect();
    onQuery = 'cut';
    await expect(client.query('')).rejects.toThrow();
    client.release();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    onQuery = 'answer';
    await expect(p.query('')).resolves.toBeDefined();
    await p.end();
  });
});
