import { Injectable, NotFoundException } from '@nestjs/common';
import { isStoreModule, type StoreModule } from '@o-stores/contracts';
import type { Kysely, QueryCreator } from 'kysely';
import { DatabaseService } from '../database/database.service';
import type { TenantDB } from '../database/types';

export interface Tenant {
  storeId: string;
  /** Nombre del esquema, p. ej. tenant_tcg. */
  schema: string;
  /** Módulos activos (sus tablas existen en el esquema). */
  modules: StoreModule[];
  /** Consultas ya dirigidas al esquema de la tienda. */
  db: QueryCreator<TenantDB>;
  /** Conexión, para abrir transacciones (dentro, usar trx.withSchema(schema)). */
  conn: Kysely<TenantDB>;
}

/** Ids de las tiendas, para tareas que recorren todas (vencer pedidos sin pagar). */
export interface StoreRef {
  id: string;
}

/**
 * Da acceso a las tablas de una tienda. Cada consulta va con withSchema, así una
 * petición nunca lee el esquema de otra tienda.
 */
@Injectable()
export class TenantDbService {
  constructor(private readonly database: DatabaseService) {}

  async forStore(storeId: string, options: { public?: boolean } = {}): Promise<Tenant> {
    const store = await this.database.db
      .selectFrom('platform.stores')
      .select(['id', 'schemaName', 'dbUrl', 'modules', 'enabled'])
      .where('id', '=', storeId)
      .executeTakeFirst();
    // Una tienda deshabilitada no existe para el público.
    if (!store || (options.public && !store.enabled)) throw new NotFoundException('Tienda no encontrada');
    const conn = this.database.forStore(store) as Kysely<TenantDB>;
    return {
      storeId: store.id,
      schema: store.schemaName,
      modules: store.modules.filter(isStoreModule),
      db: conn.withSchema(store.schemaName),
      conn,
    };
  }

  /** Tiendas habilitadas, para tareas periódicas. */
  async enabledStores(): Promise<StoreRef[]> {
    return this.database.db.selectFrom('platform.stores').select('id').where('enabled', '=', true).execute();
  }
}
