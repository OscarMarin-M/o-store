import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  fieldError,
  type DeliveryMethodDto,
  type DeliveryMethodInput,
} from '@o-stores/contracts';
import { sql, type QueryCreator } from 'kysely';
import { TenantDbService } from '../catalog/tenant-db.service';
import type { TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;

/** Formas de entrega de una tienda, con sus zonas. */
@Injectable()
export class DeliveryService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string): Promise<DeliveryMethodDto[]> {
    const { db } = await this.tenants.forStore(storeId);
    return loadMethods(db);
  }

  async create(storeId: string, input: DeliveryMethodInput): Promise<DeliveryMethodDto> {
    const tenant = await this.tenants.forStore(storeId);
    const id = await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const { max } = await db
        .selectFrom('deliveryMethods')
        .select((eb) => eb.fn.max('position').as('max'))
        .executeTakeFirstOrThrow();
      const row = await db
        .insertInto('deliveryMethods')
        .values({ ...values(input), position: (max ?? -1) + 1 })
        .returning('id')
        .executeTakeFirstOrThrow();
      await syncZones(db, row.id, input);
      return row.id;
    });
    return this.get(tenant.db, id);
  }

  async update(storeId: string, id: string, input: DeliveryMethodInput): Promise<DeliveryMethodDto> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      const result = await db
        .updateTable('deliveryMethods')
        .set({ ...values(input), updatedAt: new Date() })
        .where('id', '=', id)
        .executeTakeFirst();
      if (result.numUpdatedRows === 0n) throw new NotFoundException('Forma de entrega no encontrada');
      await syncZones(db, id, input);
    });
    return this.get(tenant.db, id);
  }

  /** Los pedidos que la usaron conservan su nombre y su costo (copiados). */
  async remove(storeId: string, id: string): Promise<void> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await db.deleteFrom('deliveryMethods').where('id', '=', id).executeTakeFirst();
    if (result.numDeletedRows === 0n) throw new NotFoundException('Forma de entrega no encontrada');
  }

  async reorder(storeId: string, ids: string[]): Promise<DeliveryMethodDto[]> {
    const tenant = await this.tenants.forStore(storeId);
    await tenant.conn.transaction().execute(async (trx) => {
      const db = trx.withSchema(tenant.schema);
      for (const [position, id] of ids.entries()) {
        await db.updateTable('deliveryMethods').set({ position }).where('id', '=', id).execute();
      }
    });
    return loadMethods(tenant.db);
  }

  private async get(db: Db, id: string): Promise<DeliveryMethodDto> {
    const method = (await loadMethods(db, id))[0];
    if (!method) throw new NotFoundException('Forma de entrega no encontrada');
    return method;
  }
}

function values(input: DeliveryMethodInput) {
  const pickup = input.type === 'pickup';
  return {
    name: input.name,
    type: input.type,
    description: input.description,
    pickupAddress: pickup ? input.pickupAddress : null,
    price: pickup ? 0 : input.price,
    freeFrom: pickup ? null : input.freeFrom,
    asksCity: pickup ? false : input.asksCity,
    asksCarrier: pickup ? false : input.asksCarrier,
    active: input.active,
  };
}

/** Deja las zonas como en `input`: conserva las que traen id, crea las nuevas, borra el resto. */
async function syncZones(db: Db, methodId: string, input: DeliveryMethodInput): Promise<void> {
  const zones = input.type === 'pickup' ? [] : input.zones;
  const keep = zones.flatMap((z) => (z.id ? [z.id] : []));
  let stale = db.deleteFrom('deliveryZones').where('methodId', '=', methodId);
  if (keep.length) stale = stale.where('id', 'not in', keep);
  await stale.execute();
  // Primero se apartan los nombres (son únicos por forma) para poder intercambiarlos.
  if (keep.length) {
    await db
      .updateTable('deliveryZones')
      .set({ name: sql<string>`id::text` })
      .where('methodId', '=', methodId)
      .execute();
  }
  for (const [position, zone] of zones.entries()) {
    if (zone.id) {
      const result = await db
        .updateTable('deliveryZones')
        .set({ name: zone.name, price: zone.price, position })
        .where('id', '=', zone.id)
        .where('methodId', '=', methodId)
        .executeTakeFirst();
      if (result.numUpdatedRows === 0n) {
        throw new BadRequestException(fieldError(`zones.${position}`, 'Esta zona ya no existe; recarga la página'));
      }
    } else {
      await db
        .insertInto('deliveryZones')
        .values({ methodId, name: zone.name, price: zone.price, position })
        .execute();
    }
  }
}

/** Formas de entrega (todas, o una) con sus zonas, en orden. */
export async function loadMethods(db: Db, id?: string, onlyActive = false): Promise<DeliveryMethodDto[]> {
  let query = db.selectFrom('deliveryMethods').selectAll().orderBy('position').orderBy('name');
  if (id) query = query.where('id', '=', id);
  if (onlyActive) query = query.where('active', '=', true);
  const methods = await query.execute();
  if (!methods.length) return [];
  const zones = await db
    .selectFrom('deliveryZones')
    .selectAll()
    .where(
      'methodId',
      'in',
      methods.map((m) => m.id),
    )
    .orderBy('position')
    .execute();
  return methods.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    description: m.description,
    pickupAddress: m.pickupAddress,
    price: Number(m.price),
    freeFrom: m.freeFrom === null ? null : Number(m.freeFrom),
    asksCity: m.asksCity,
    asksCarrier: m.asksCarrier,
    active: m.active,
    position: m.position,
    zones: zones
      .filter((z) => z.methodId === m.id)
      .map((z) => ({ id: z.id, name: z.name, price: Number(z.price) })),
  }));
}
