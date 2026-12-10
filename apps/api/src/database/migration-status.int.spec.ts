import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestStore, MIGRATIONS, type TestStore } from '../testing/pglite';
import { MigrationRunner } from './migration-runner';
import { sqlPendingCommand } from './migration-status';

describe('migraciones pendientes (Postgres en memoria)', () => {
  let store: TestStore;
  const runner = new MigrationRunner(MIGRATIONS);

  beforeAll(async () => {
    store = await createTestStore(['apparel'], 'tenant_demo');
  }, 60_000);

  afterAll(async () => {
    await store?.close();
  });

  it('una tienda recién migrada no tiene pendientes', async () => {
    expect(await runner.pendingTenant(store.db, 'tenant_demo', ['apparel'])).toEqual([]);
  });

  it('lo que no figura en schema_migrations sale como pendiente, sin aplicarlo', async () => {
    await sql`delete from tenant_demo.schema_migrations where name = 'tenant/base/0013_activity_origin.sql'`.execute(store.db);
    expect(await runner.pendingTenant(store.db, 'tenant_demo', ['apparel'])).toEqual(['tenant/base/0013_activity_origin.sql']);
    // Solo lee: sigue sin registrarse.
    expect(await runner.pendingTenant(store.db, 'tenant_demo', ['apparel'])).toHaveLength(1);
  });

  it('un esquema sin tabla de registro tiene todo pendiente', async () => {
    const pending = await runner.pendingTenant(store.db, 'tenant_nueva', []);
    expect(pending[0]).toBe('tenant/base/0001_init.sql');
    expect(pending.every((name) => name.startsWith('tenant/base/'))).toBe(true);
  });
});

describe('sqlPendingCommand', () => {
  it('arma los argumentos de tools/sql-pendiente.mjs', () => {
    expect(
      sqlPendingCommand([
        { schema: 'platform', storeName: null, pending: ['platform/0007_x.sql'] },
        { schema: 'tenant_tcg', storeName: 'TCG', pending: ['tenant/base/0012_a.sql', 'tenant/modules/apparel/0002_b.sql'] },
      ]),
    ).toBe('node tools/sql-pendiente.mjs platform:0007_x.sql tenant_tcg:base:0012_a.sql tenant_tcg:apparel:0002_b.sql');
    expect(sqlPendingCommand([])).toBeNull();
  });
});
