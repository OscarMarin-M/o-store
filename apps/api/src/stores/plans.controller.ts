import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { storePaymentInputSchema, storePlanInputSchema, type StorePaymentInput, type StorePlanInput } from '@o-stores/contracts';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { PlansService } from './plans.service';

/** Planes y pagos de las tiendas: solo la plataforma. */
@Controller('platform/plans')
@Roles('super_admin')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  list() {
    return this.plans.list();
  }

  @Put(':storeId')
  save(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(storePlanInputSchema)) body: StorePlanInput) {
    return this.plans.save(storeId, body);
  }

  @Delete(':storeId')
  @HttpCode(204)
  remove(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.plans.remove(storeId);
  }

  @Get(':storeId/payments')
  payments(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.plans.payments(storeId);
  }

  @Post(':storeId/payments')
  pay(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(storePaymentInputSchema)) body: StorePaymentInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.plans.pay(storeId, body, user);
  }

  @Delete(':storeId/payments/:paymentId')
  @HttpCode(204)
  undoPayment(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.plans.undoPayment(storeId, paymentId);
  }
}

/** Aviso de plan vencido para el dueño. */
@Controller('stores/:storeId/plan-notice')
export class PlanNoticeController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @Roles('store_owner')
  async notice(@Param('storeId', ParseUUIDPipe) storeId: string) {
    // Dentro de un objeto: Nest manda un null suelto como cuerpo vacío, que no es JSON.
    return { notice: await this.plans.notice(storeId) };
  }
}
