import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  deliveryMethodInputSchema,
  reorderDeliveryMethodsSchema,
  type DeliveryMethodInput,
} from '@o-stores/contracts';
import { Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { DeliveryService } from './delivery.service';

/** Formas de entrega. El personal las ve (para registrar pedidos); las cambia el dueño. */
@Controller('stores/:storeId/delivery-methods')
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  @Roles('store_owner', 'store_staff')
  list(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.delivery.list(storeId);
  }

  @Post()
  @Roles('store_owner')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(deliveryMethodInputSchema)) body: DeliveryMethodInput,
  ) {
    return this.delivery.create(storeId, body);
  }

  /** Antes que ':methodId' para que 'order' no se tome como id. */
  @Put('order')
  @Roles('store_owner')
  reorder(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(reorderDeliveryMethodsSchema)) body: { ids: string[] },
  ) {
    return this.delivery.reorder(storeId, body.ids);
  }

  @Put(':methodId')
  @Roles('store_owner')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('methodId', ParseUUIDPipe) methodId: string,
    @Body(new ZodBody(deliveryMethodInputSchema)) body: DeliveryMethodInput,
  ) {
    return this.delivery.update(storeId, methodId, body);
  }

  @Delete(':methodId')
  @HttpCode(204)
  @Roles('store_owner')
  remove(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('methodId', ParseUUIDPipe) methodId: string,
  ) {
    return this.delivery.remove(storeId, methodId);
  }
}
