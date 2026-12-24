import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  fieldError,
  type CustomerDto,
  type CustomerInput,
  type CustomerListDto,
  type CustomerListQuery,
} from '@o-stores/contracts';
import { sql, type QueryCreator, type SelectQueryBuilder } from 'kysely';
import { TenantDbService } from '../catalog/tenant-db.service';
import { paginate } from '../common/paginate';
import { isUniqueViolation } from '../common/pg-errors';
import type { CustomersTable, TenantDB } from '../database/types';

type Db = QueryCreator<TenantDB>;
type CustomerDB = TenantDB & { c: CustomersTable };

interface CustomerRow {
  id: string;
  userId: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  documentNumber: string | null;
  businessName: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  orderCount: string | number | bigint | null;
  totalSpent: string | number | null;
  lastOrderAt: Date | null;
}

/**
 * Texto en el que se busca un cliente. Es la expresión del índice
 * customers_search_idx (migración tenant 0004): si cambia una, cambiar la otra.
 */
export function customerSearchExpression(schema: string, alias: string) {
  const col = (name: string) => sql.ref(`${alias}.${name}`);
  return sql`${sql.id(schema, 'search_text')}(${col('name')} || ' ' || coalesce(${col('phone')}, '') || ' ' || coalesce(${col('email')}, '') || ' ' || coalesce(${col('document_number')}, ''))`;
}

/** Busca "contiene" sin tildes ni mayúsculas (ver migración tenant 0003). */
export function searchTerm(schema: string, q: string) {
  const term = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  return sql`${sql.id(schema, 'search_text')}(${term})`;
}

@Injectable()
export class CustomersService {
  constructor(private readonly tenants: TenantDbService) {}

  async list(storeId: string, query: CustomerListQuery): Promise<CustomerListDto> {
    const { db, schema } = await this.tenants.forStore(storeId);
    let base = db.selectFrom('customers as c');
    if (query.q) {
      base = base.where(
        sql<boolean>`${customerSearchExpression(schema, 'c')} like ${searchTerm(schema, query.q)}`,
      );
    }
    return paginate(
      base,
      (qb) =>
        this.columns(qb)
          .$call((q) => {
            // Sin pedidos (null) al final en cualquier sentido.
            const nullsLast = (column: string) =>
              q.orderBy(sql`${sql.ref(column)} ${sql.raw(query.dir)} nulls last`);
            switch (query.sort) {
              case 'name':
                return q.orderBy(sql`lower(${sql.ref('c.name')})`, query.dir);
              case 'lastOrderAt':
                return nullsLast('lastOrderAt');
              case 'totalSpent':
                return nullsLast('totalSpent');
              default:
                return q.orderBy('c.createdAt', query.dir);
            }
          })
          .orderBy('c.id'),
      query,
      (row) => toDto(row as unknown as CustomerRow),
    );
  }

  async get(storeId: string, id: string): Promise<CustomerDto> {
    const { db } = await this.tenants.forStore(storeId);
    return this.find(db, id);
  }

  async create(storeId: string, input: CustomerInput): Promise<CustomerDto> {
    const { db } = await this.tenants.forStore(storeId);
    const row = await this.translate(() =>
      db.insertInto('customers').values(input).returning('id').executeTakeFirstOrThrow(),
    );
    return this.find(db, row.id);
  }

  async update(storeId: string, id: string, input: CustomerInput): Promise<CustomerDto> {
    const { db } = await this.tenants.forStore(storeId);
    const result = await this.translate(() =>
      db
        .updateTable('customers')
        .set({ ...input, updatedAt: new Date() })
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (result.numUpdatedRows === 0n) throw new NotFoundException('Cliente no encontrado');
    return this.find(db, id);
  }

  // ---- Interno ----

  /** Columnas del cliente y sus cifras de pedidos (sin contar los cancelados). */
  private columns<O>(qb: SelectQueryBuilder<CustomerDB, 'c', O>) {
    return qb.selectAll('c').select((eb) => {
      const orders = () =>
        eb
          .selectFrom('orders as o')
          .whereRef('o.customerId', '=', 'c.id')
          .where('o.status', '!=', 'cancelled');
      return [
        orders().select(eb.fn.countAll().as('n')).as('orderCount'),
        orders()
          .select((o) => {
            // Lo que pagó de más o se le devolvió en cambios posteriores.
            const returns = o
              .selectFrom('orderReturns as r')
              .whereRef('r.orderId', '=', 'o.id')
              .select(sql<string>`coalesce(sum(r.difference), 0)`.as('d'));
            return sql<string>`coalesce(sum(o.total + ${returns}), 0)`.as('s');
          })
          .as('totalSpent'),
        orders().select((inner) => inner.fn.max('o.createdAt').as('m')).as('lastOrderAt'),
      ];
    });
  }

  private async find(db: Db, id: string): Promise<CustomerDto> {
    const row = await this.columns(db.selectFrom('customers as c').where('c.id', '=', id)).executeTakeFirst();
    if (!row) throw new NotFoundException('Cliente no encontrado');
    return toDto(row as unknown as CustomerRow);
  }

  private async translate<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(fieldError('email', 'Ya hay un cliente con ese correo; búscalo en la lista'));
      }
      throw error;
    }
  }
}

function toDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    name: row.name ?? '',
    phone: row.phone,
    email: row.email,
    documentNumber: row.documentNumber,
    businessName: row.businessName,
    notes: row.notes,
    hasAccount: row.userId !== null,
    orderCount: Number(row.orderCount ?? 0),
    totalSpent: Number(row.totalSpent ?? 0),
    lastOrderAt: row.lastOrderAt ? new Date(row.lastOrderAt).toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
