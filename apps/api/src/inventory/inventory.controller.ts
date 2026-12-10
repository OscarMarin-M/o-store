import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  stockMovementInputSchema,
  stockMovementListQuerySchema,
  type StockMovementInput,
  type StockMovementListQuery,
} from '@o-stores/contracts';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { InventoryService } from './inventory.service';

/** Inventario del día a día: lo ve y lo usa todo el equipo de la tienda. */
@Controller('stores/:storeId/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('movements')
  @Roles('store_owner', 'store_staff')
  list(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(stockMovementListQuerySchema)) query: StockMovementListQuery,
  ) {
    return this.inventory.list(storeId, query);
  }

  @Post('movements')
  @Roles('store_owner', 'store_staff')
  record(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(stockMovementInputSchema)) body: StockMovementInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.record(storeId, body, user);
  }
}
