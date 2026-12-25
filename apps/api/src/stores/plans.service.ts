import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  planState,
  type PlanNoticeDto,
  type StorePaymentDto,
  type StorePaymentInput,
  type StorePlanDto,
  type StorePlanInput,
} from '@o-stores/contracts';
import { sql, type RawBuilder } from 'kysely';
import type { AuthUser } from '../auth/auth.types';
import { todayInLaPaz } from '../common/today';
import { AppConfig } from '../config/app-config';
import { DatabaseService } from '../database/database.service';

/** Un `date` como AAAA-MM-DD: pg lo convertiría en una hora del servidor. */
const day = (column: string): RawBuilder<string> => sql<string>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;

/** Planes de las tiendas y sus pagos a la plataforma. Vencer solo avisa: aquí nada cierra una tienda. */
@Injectable()
export class PlansService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: AppConfig,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(): Promise<StorePlanDto[]> {
    const rows = await this.plans().execute();
    return rows.map((r) => ({ ...r, monthlyAmount: Number(r.monthlyAmount) }));
  }

  /** Pone o cambia el plan. Corregir «Pagado hasta» aquí no anota ningún pago. */
  async save(storeId: string, input: StorePlanInput): Promise<StorePlanDto> {
    const store = await this.db.selectFrom('platform.stores').select('id').where('id', '=', storeId).executeTakeFirst();
    if (!store) throw new NotFoundException('Tienda no encontrada');
    await this.db
      .insertInto('platform.storePlans')
      .values({ storeId, ...input })
      .onConflict((oc) => oc.column('storeId').doUpdateSet({ ...input, updatedAt: new Date() }))
      .execute();
    return { storeId, ...input };
  }

  /** Deja la tienda sin plan; sus pagos anotados se conservan. */
  async remove(storeId: string): Promise<void> {
    await this.db.deleteFrom('platform.storePlans').where('storeId', '=', storeId).execute();
  }

  async payments(storeId: string): Promise<StorePaymentDto[]> {
    const rows = await this.db
      .selectFrom('platform.storePayments')
      .select([
        'id',
        'amount',
        'reference',
        'createdByEmail',
        'createdAt',
        day('paidOn').as('paidOn'),
        day('previousUntil').as('previousUntil'),
        day('paidUntil').as('paidUntil'),
      ])
      .where('storeId', '=', storeId)
      .orderBy('createdAt', 'desc')
      .limit(24)
      .execute();
    return rows.map((r) => ({ ...r, amount: Number(r.amount), createdAt: r.createdAt.toISOString() }));
  }

  async pay(storeId: string, input: StorePaymentInput, user: AuthUser): Promise<StorePlanDto> {
    return this.db.transaction().execute(async (trx) => {
      // Solo avanza si «Pagado hasta» sigue como lo vio quien lo registra: pulsar dos veces no cobra dos meses.
      const moved = await trx
        .updateTable('platform.storePlans')
        .set({ paidUntil: input.paidUntil, updatedAt: new Date() })
        .where('storeId', '=', storeId)
        .where(day('paidUntil'), '=', input.previousUntil)
        .returning(['name', 'monthlyAmount'])
        .executeTakeFirst();
      if (!moved) {
        const plan = await trx.selectFrom('platform.storePlans').select('storeId').where('storeId', '=', storeId).executeTakeFirst();
        if (!plan) throw new NotFoundException('Esta tienda no tiene plan');
        throw new ConflictException('El plan cambió mientras tanto: quizá este pago ya se registró. Revisa los pagos de la tienda.');
      }
      await trx
        .insertInto('platform.storePayments')
        .values({ storeId, ...input, createdBy: user.id, createdByEmail: user.email })
        .execute();
      return { storeId, name: moved.name, monthlyAmount: Number(moved.monthlyAmount), paidUntil: input.paidUntil };
    });
  }

  /** Anula el último pago y deja «Pagado hasta» como estaba. Los anteriores no se tocan: el siguiente cuenta desde ellos. */
  async undoPayment(storeId: string, paymentId: string): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const last = await trx
        .selectFrom('platform.storePayments')
        .select(['id', day('previousUntil').as('previousUntil'), day('paidUntil').as('paidUntil')])
        .where('storeId', '=', storeId)
        .orderBy('createdAt', 'desc')
        .limit(1)
        .forUpdate()
        .executeTakeFirst();
      if (!last) throw new NotFoundException('Pago no encontrado');
      if (last.id !== paymentId) throw new ConflictException('Solo se puede anular el último pago');
      await trx.deleteFrom('platform.storePayments').where('id', '=', paymentId).execute();
      // Si después se corrigió la fecha a mano, esa corrección manda.
      await trx
        .updateTable('platform.storePlans')
        .set({ paidUntil: last.previousUntil, updatedAt: new Date() })
        .where('storeId', '=', storeId)
        .where(day('paidUntil'), '=', last.paidUntil)
        .execute();
    });
  }

  /** Lo que ve el dueño: solo si venció. */
  async notice(storeId: string, today = todayInLaPaz()): Promise<PlanNoticeDto | null> {
    const plan = await this.plans().where('storeId', '=', storeId).executeTakeFirst();
    if (!plan || planState(plan.paidUntil, today).kind !== 'overdue') return null;
    return { name: plan.name, paidUntil: plan.paidUntil, whatsapp: this.config.platformWhatsapp };
  }

  private plans() {
    return this.db.selectFrom('platform.storePlans').select(['storeId', 'name', 'monthlyAmount', day('paidUntil').as('paidUntil')]);
  }
}
