import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  fieldError,
  type SizeGuideDto,
  type SizeGuideInput,
  type SizeGuideRow,
} from '@o-stores/contracts';
import type { QueryCreator } from 'kysely';
import { TenantDbService } from '../../catalog/tenant-db.service';
import { isUniqueViolation } from '../../common/pg-errors';
import { requireModule } from '../module-data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = QueryCreator<any>;

interface GuideRow {
  id: string;
  name: string;
  measures: string[];
  rows: SizeGuideRow[];
  note: string | null;
  updatedAt: Date;
  productCount: string | number | bigint | null;
}

/** Guías de tallas del módulo apparel: tablas de medidas que se enlazan a productos. */
@Injectable()
export class SizeGuidesService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string): Promise<SizeGuideDto[]> {
    const db = await this.db(storeId);
    const rows = await this.query(db).orderBy('g.name').execute();
    return rows.map((row) => toDto(row as GuideRow));
  }

  async get(storeId: string, id: string): Promise<SizeGuideDto> {
    return this.find(await this.db(storeId), id);
  }

  async create(storeId: string, input: SizeGuideInput): Promise<SizeGuideDto> {
    const db = await this.db(storeId);
    const row = await this.translate(() =>
      db
        .insertInto('apparel_size_guides')
        .values(values(input))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    return this.find(db, row.id);
  }

  async update(storeId: string, id: string, input: SizeGuideInput): Promise<SizeGuideDto> {
    const db = await this.db(storeId);
    const result = await this.translate(() =>
      db
        .updateTable('apparel_size_guides')
        .set({ ...values(input), updatedAt: new Date() })
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (result.numUpdatedRows === 0n) throw new NotFoundException('Guía de tallas no encontrada');
    return this.find(db, id);
  }

  /** Los productos que la usaban se quedan sin guía (on delete set null). */
  async remove(storeId: string, id: string): Promise<void> {
    const db = await this.db(storeId);
    const result = await db.deleteFrom('apparel_size_guides').where('id', '=', id).executeTakeFirst();
    if (result.numDeletedRows === 0n) throw new NotFoundException('Guía de tallas no encontrada');
  }

  // ---- Interno ----

  private async db(storeId: string): Promise<AnyDb> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');
    return tenant.db as unknown as AnyDb;
  }

  private query(db: AnyDb) {
    return db
      .selectFrom('apparel_size_guides as g')
      .select(['g.id', 'g.name', 'g.measures', 'g.rows', 'g.note', 'g.updatedAt'])
      .select((eb) =>
        eb
          .selectFrom('apparel_products as ap')
          .innerJoin('products as p', 'p.id', 'ap.productId')
          .whereRef('ap.sizeGuideId', '=', 'g.id')
          .where('p.status', '!=', 'archived')
          .select(eb.fn.countAll().as('n'))
          .as('productCount'),
      );
  }

  private async find(db: AnyDb, id: string): Promise<SizeGuideDto> {
    const row = await this.query(db).where('g.id', '=', id).executeTakeFirst();
    if (!row) throw new NotFoundException('Guía de tallas no encontrada');
    return toDto(row as GuideRow);
  }

  private async translate<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(fieldError('name', 'Ya tienes una guía con ese nombre; elige otro'));
      }
      throw error;
    }
  }
}

function values(input: SizeGuideInput) {
  return {
    name: input.name,
    measures: input.measures,
    // jsonb: pg convertiría un array de JS en un array de Postgres, no en JSON.
    rows: JSON.stringify(input.rows),
    note: input.note,
  };
}

function toDto(row: GuideRow): SizeGuideDto {
  return {
    id: row.id,
    name: row.name,
    measures: row.measures,
    rows: row.rows,
    note: row.note,
    productCount: Number(row.productCount ?? 0),
    updatedAt: row.updatedAt.toISOString(),
  };
}
