import { Injectable, Logger } from '@nestjs/common';
import type { PendingMigrationsDto, PendingMigrationsSchemaDto } from '@o-stores/contracts';
import { DatabaseService } from './database.service';
import { MigrationRunner } from './migration-runner';

/**
 * Qué migraciones del repositorio faltan en la base (platform y cada tienda).
 * Solo lee: aplicar sigue siendo cosa de Oscar en el SQL Editor (o de
 * `api:migrate`). Sin esto, una migración olvidada solo se nota como
 * «relation does not exist» en mitad de una petición.
 */
@Injectable()
export class MigrationStatus {
  private readonly logger = new Logger(MigrationStatus.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly runner: MigrationRunner,
  ) {}

  async check(): Promise<PendingMigrationsDto> {
    const schemas: PendingMigrationsSchemaDto[] = [];
    const platform = await this.runner.pendingPlatform(this.database.db);
    if (platform.length) schemas.push({ schema: 'platform', storeName: null, pending: platform });

    const stores = await this.database.db
      .selectFrom('platform.stores')
      .select(['name', 'schemaName', 'modules', 'dbUrl'])
      .orderBy('schemaName')
      .execute();
    for (const store of stores) {
      const pending = await this.runner.pendingTenant(this.database.forStore(store), store.schemaName, store.modules);
      if (pending.length) schemas.push({ schema: store.schemaName, storeName: store.name, pending });
    }
    return { schemas, command: sqlPendingCommand(schemas) };
  }

  /** Al arrancar la API: avisa en la terminal sin frenar el arranque. */
  async warnAtStartup(): Promise<void> {
    try {
      const { schemas, command } = await this.check();
      if (!schemas.length) return;
      for (const s of schemas) {
        this.logger.warn(`Faltan migraciones en ${s.schema}: ${s.pending.join(', ')}`);
      }
      this.logger.warn(`Sin ellas, algunas peticiones darán «relation does not exist». Genera el SQL con:\n  ${command}\ny ejecuta db/sql-editor/pendiente.sql en el SQL Editor de Supabase.`);
    } catch (error) {
      this.logger.warn(`No se pudieron comprobar las migraciones: ${error instanceof Error ? error.message : error}`);
    }
  }
}

/**
 * Argumentos de tools/sql-pendiente.mjs: `tenant/base/0012_x.sql` en
 * tenant_tcg → `tenant_tcg:base:0012_x.sql`; un módulo → `tenant_tcg:apparel:…`;
 * platform → `platform:0006_x.sql`.
 */
export function sqlPendingCommand(schemas: readonly PendingMigrationsSchemaDto[]): string | null {
  const args: string[] = [];
  for (const { schema, pending } of schemas) {
    for (const name of pending) {
      const parts = name.split('/');
      const file = parts[parts.length - 1];
      if (parts[0] === 'platform') args.push(`platform:${file}`);
      else if (parts[1] === 'base') args.push(`${schema}:base:${file}`);
      else args.push(`${schema}:${parts[2]}:${file}`);
    }
  }
  return args.length ? `node tools/sql-pendiente.mjs ${args.join(' ')}` : null;
}
