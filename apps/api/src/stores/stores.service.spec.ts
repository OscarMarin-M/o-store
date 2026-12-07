import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/app-config';
import type { DatabaseService } from '../database/database.service';
import type { DB } from '../database/types';
import { createTestDb } from '../testing/pglite';
import { StoresService } from './stores.service';

const STORE = '11111111-1111-4111-8111-111111111111';

// Lo justo de platform/0001_init.sql para los dominios.
const SQL = `
create schema platform;
create table platform.stores (id uuid primary key);
create table platform.store_domains (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references platform.stores (id) on delete cascade,
  domain text not null unique,
  is_primary boolean not null default false,
  verified boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index store_domains_one_primary_idx on platform.store_domains (store_id) where is_primary;
insert into platform.stores values ('${STORE}');
`;

describe('dominio principal', () => {
  let db: Kysely<DB>;
  let service: StoresService;
  let a: string;
  let b: string;

  beforeAll(async () => {
    db = await createTestDb<DB>(SQL);
    const config = { domainVerifySecret: 'secreto' } as AppConfig;
    service = new StoresService({ db } as DatabaseService, null as never, null as never, config, null as never);
    const insert = (domain: string) =>
      db.insertInto('platform.storeDomains').values({ storeId: STORE, domain, verified: true }).returning('id').executeTakeFirstOrThrow();
    a = (await insert('cartas.com.bo')).id;
    b = (await insert('www.cartas.com.bo')).id;
  });
  afterAll(() => db.destroy());

  const primaries = async () =>
    (await service.listDomains(STORE)).filter((d) => d.isPrimary).map((d) => d.domain);

  it('hacer principal un dominio se lo quita al anterior', async () => {
    await service.updateDomain(STORE, a, { isPrimary: true }, true);
    await service.updateDomain(STORE, b, { isPrimary: true }, true);
    expect(await primaries()).toEqual(['www.cartas.com.bo']);
  });

  it('quitarle el principal deja el subdominio como principal', async () => {
    const updated = await service.updateDomain(STORE, b, { isPrimary: false }, true);
    expect(updated.isPrimary).toBe(false);
    expect(await primaries()).toEqual([]);
  });

  it('quitar la verificación también quita el principal', async () => {
    await service.updateDomain(STORE, a, { isPrimary: true }, true);
    const updated = await service.updateDomain(STORE, a, { verified: false }, true);
    expect(updated).toMatchObject({ verified: false, isPrimary: false });
  });
});
