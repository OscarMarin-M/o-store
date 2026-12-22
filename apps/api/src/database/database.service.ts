import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { CamelCasePlugin, Kysely, PostgresDialect } from 'kysely';
import { rootCertificates } from 'node:tls';
import { Pool, type PoolConfig } from 'pg';
import { AppConfig } from '../config/app-config';
import { SUPABASE_ROOT_CA } from './supabase-ca';
import type { DB } from './types';

/** CA en las que se confía: las públicas de Node más la raíz propia de Supabase. */
const TRUSTED_CAS = [...rootCertificates, SUPABASE_ROOT_CA];

/**
 * Opciones de conexión. Fuera de localhost, TLS validando la cadena y el nombre
 * del servidor (sin esto, alguien en medio de la red podría hacerse pasar por la
 * base y recibir la contraseña). Los parámetros ssl* de la URL se quitan: pg los
 * antepone a la opción `ssl` y un `sslmode` podría apagar la validación sin avisar.
 */
export function poolConfig(connectionString: string): PoolConfig {
  const url = new URL(connectionString);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl')) url.searchParams.delete(key);
  }
  return {
    connectionString: url.toString(),
    max: 5,
    ssl: local ? undefined : { ca: TRUSTED_CAS, rejectUnauthorized: true },
  };
}

const logger = new Logger('Postgres');

/**
 * Pool que sobrevive a los cortes de red. pg avisa de una conexión caída con el evento
 * `error`, y en Node un `error` que nadie escucha cierra el proceso. Lo lanzan los dos: el
 * pool, si la conexión estaba libre, y la propia conexión, si estaba en uso. La consulta en
 * curso falla igual (llega como error a quien la pidió) y la siguiente abre otra conexión.
 */
export function createPool(config: PoolConfig): Pool {
  const pool = new Pool(config);
  pool.on('connect', (client) =>
    client.on('error', (error) => logger.warn(`Se cortó una conexión con la base: ${error.message}`)),
  );
  // Ya lo registró la conexión; aquí basta con escucharlo.
  pool.on('error', () => undefined);
  return pool;
}

function createKysely<T>(connectionString: string): Kysely<T> {
  return new Kysely<T>({
    dialect: new PostgresDialect({ pool: createPool(poolConfig(connectionString)) }),
    // maintainNestedObjectKeys: no tocar las claves de los JSONB (theme, attributes).
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  /** Base de datos principal: esquema platform y las tiendas sin db_url. */
  readonly db: Kysely<DB>;
  private readonly external = new Map<string, Kysely<unknown>>();

  constructor(config: AppConfig) {
    this.db = createKysely<DB>(config.databaseUrl);
  }

  /**
   * Conexión donde vive el esquema de una tienda: la principal, o la de su
   * propio proyecto si tiene db_url. Las externas se reutilizan.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  forStore(store: { dbUrl: string | null }): Kysely<any> {
    if (!store.dbUrl) return this.db;
    let conn = this.external.get(store.dbUrl);
    if (!conn) {
      conn = createKysely<unknown>(store.dbUrl);
      this.external.set(store.dbUrl, conn);
    }
    return conn;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.db.destroy(),
      ...[...this.external.values()].map((conn) => conn.destroy()),
    ]);
  }
}
