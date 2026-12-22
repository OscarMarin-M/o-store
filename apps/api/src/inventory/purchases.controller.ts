import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  purchaseInputSchema,
  purchaseListQuerySchema,
  type PurchaseInput,
  type PurchaseListQuery,
} from '@o-stores/contracts';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { PurchasesService } from './purchases.service';

/** Compras por lote: llevan costos, así que solo el dueño (el personal no ve dinero). */
@Controller('stores/:storeId/inventory/purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get()
  @Roles('store_owner')
  list(@Param('storeId', ParseUUIDPipe) storeId: string, @Query(new ZodBody(purchaseListQuerySchema)) query: PurchaseListQuery) {
    return this.purchases.list(storeId, query);
  }

  @Get('overview')
  @Roles('store_owner')
  overview(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.purchases.overview(storeId);
  }

  @Get(':purchaseId')
  @Roles('store_owner')
  get(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('purchaseId', ParseUUIDPipe) purchaseId: string) {
    return this.purchases.get(storeId, purchaseId);
  }

  @Post()
  @Roles('store_owner')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(purchaseInputSchema)) body: PurchaseInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.purchases.create(storeId, body, user);
  }

  @Post(':purchaseId/cancel')
  @Roles('store_owner')
  cancel(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.purchases.cancel(storeId, purchaseId, user);
  }
}
