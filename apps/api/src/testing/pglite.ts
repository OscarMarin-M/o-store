import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import type { StoreModule } from '@o-stores/contracts';
import {
  CamelCasePlugin,
  CompiledQuery,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import { fileURLToPath } from 'node:url';
import type { Tenant } from '../catalog/tenant-db.service';
import { MigrationRunner } from '../database/migration-runner';
import type { TenantDB } from '../database/types';

/*
 * Postgres de verdad, en memoria y sin instalar nada (PGlite), para pruebas de
 * integración: aplica las migraciones reales y ejecuta las consultas de los
 * servicios tal como lo harían contra Supabase.
 */

export const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations', import.meta.url));

/** Conecta Kysely con PGlite: una sola conexión, como un cliente de pg. */
class PGliteDriver implements Driver {
  private readonly connection: DatabaseConnection;

  constructor(private readonly pg: PGlite) {
    this.connection = {
      executeQuery: async <R>(query: CompiledQuery): Promise<QueryResult<R>> => {
        // Un archivo de migración trae varias sentencias: eso va por exec().
        if (query.parameters.length === 0 && query.sql.includes(';')) {
          const results = await this.pg.exec(query.sql);
          return { rows: (results[results.length - 1]?.rows ?? []) as R[] };
        }
        const result = await this.pg.query<R>(query.sql, [...query.parameters]);
        return {
          rows: result.rows,
          numAffectedRows: result.affectedRows === undefined ? undefined : BigInt(result.affectedRows),
        };
      },
      streamQuery: () => {
        throw new Error('streamQuery no está disponible en las pruebas');
      },
    };
  }

  async init(): Promise<void> {
    // Nada que preparar.
  }

  async acquireConnection(): Promise<DatabaseConnection> {
    return this.connection;
  }

  async beginTransaction(conn: DatabaseConnection): Promise<void> {
    await conn.executeQuery(CompiledQuery.raw('begin'));
  }

  async commitTransaction(conn: DatabaseConnection): Promise<void> {
    await conn.executeQuery(CompiledQuery.raw('commit'));
  }

  async rollbackTransaction(conn: DatabaseConnection): Promise<void> {
    await conn.executeQuery(CompiledQuery.raw('rollback'));
  }

  async releaseConnection(): Promise<void> {
    // Una sola conexión compartida.
  }

  async destroy(): Promise<void> {
    await this.pg.close();
  }
}

export interface TestStore {
  /** Lo que devolvería TenantDbService.forStore para esta tienda. */
  tenant: Tenant;
  /** Para que los servicios lo reciban como TenantDbService. */
  tenants: { forStore: () => Promise<Tenant> };
  db: Kysely<TenantDB>;
  close(): Promise<void>;
}

/** Una tienda de prueba con todas las migraciones aplicadas (base y módulos). */
export async function createTestStore(
  modules: StoreModule[] = [],
  schema = 'tenant_test',
): Promise<TestStore> {
  const pg = new PGlite({ extensions: { pg_trgm, unaccent } });
  await pg.exec('create schema extensions');
  const db = new Kysely<TenantDB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new PGliteDriver(pg),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    // Igual que en database.service.ts.
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
  await db.transaction().execute((trx) => new MigrationRunner(MIGRATIONS).migrateTenant(trx, schema, modules));
  const tenant: Tenant = { storeId: 'store-test', schema, modules, db: db.withSchema(schema), conn: db };
  return {
    tenant,
    tenants: { forStore: async () => tenant },
    db,
    close: () => db.destroy(),
  };
}

/**
 * Base en memoria con el SQL que se le pase, para probar servicios de `platform`
 * (sus migraciones dependen de esquemas de Supabase como auth y storage).
 */
export async function createTestDb<T>(sql: string): Promise<Kysely<T>> {
  const pg = new PGlite();
  await pg.exec(sql);
  return new Kysely<T>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new PGliteDriver(pg),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
}
