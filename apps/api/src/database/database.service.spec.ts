import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { poolConfig } from './database.service';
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
