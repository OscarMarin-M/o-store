import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  counterSaleSchema,
  orderAttentionQuerySchema,
  type CounterSaleInput,
  orderInputSchema,
  orderListQuerySchema,
  orderNoteInputSchema,
  orderReturnInputSchema,
  orderShipmentInputSchema,
  orderStatusInputSchema,
  orderUpdateSchema,
  sellableQuerySchema,
  shipmentPhotoUploadSchema,
  type OrderAttentionQuery,
  type OrderInput,
  type OrderListQuery,
  type OrderNoteInput,
  type OrderReturnInput,
  type OrderShipmentInput,
  type OrderStatusInput,
  type OrderUpdateInput,
  type SellableQuery,
  type ShipmentPhotoUploadInput,
} from '@o-stores/contracts';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { OrdersService } from './orders.service';
import { ReturnsService } from './returns.service';

@Controller('stores/:storeId/orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly returns: ReturnsService,
  ) {}

  @Get()
  @Roles('store_owner', 'store_staff')
  list(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(orderListQuerySchema)) query: OrderListQuery,
  ) {
    return this.orders.list(storeId, query);
  }

  /** Cuántos pedidos piden algo al equipo (para el menú). Antes que ':orderId'. */
  @Get('attention')
  @Roles('store_owner', 'store_staff')
  attention(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(orderAttentionQuerySchema)) query: OrderAttentionQuery,
  ) {
    return this.orders.attention(storeId, query.since);
  }

  /** Antes que ':orderId' para que 'sellable' no se tome como id. */
  @Get('sellable')
  @Roles('store_owner', 'store_staff')
  sellable(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(sellableQuerySchema)) query: SellableQuery,
  ) {
    return this.orders.sellable(storeId, query.q, query.productId);
  }

  @Post()
  @Roles('store_owner', 'store_staff')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(orderInputSchema)) body: OrderInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.create(storeId, body, user);
  }

  /** Venta en mostrador (sección Vender). Antes que ':orderId'. */
  @Post('counter')
  @Roles('store_owner', 'store_staff')
  counter(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(counterSaleSchema)) body: CounterSaleInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.createCounterSale(storeId, body, user);
  }

  @Get(':orderId')
  @Roles('store_owner', 'store_staff')
  get(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.orders.get(storeId, orderId);
  }

  @Put(':orderId')
  @Roles('store_owner', 'store_staff')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(orderUpdateSchema)) body: OrderUpdateInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.update(storeId, orderId, body, user);
  }

  @Post(':orderId/status')
  @Roles('store_owner', 'store_staff')
  setStatus(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(orderStatusInputSchema)) body: OrderStatusInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.setStatus(storeId, orderId, body, user);
  }

  /** URL firmada para subir la foto de la guía de envío (encomienda). */
  @Post(':orderId/shipment-upload')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  shipmentUpload(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(shipmentPhotoUploadSchema)) body: ShipmentPhotoUploadInput,
  ) {
    return this.orders.shipmentUpload(storeId, orderId, body.extension);
  }

  /** Corrige la guía, su foto o el mensaje de un pedido ya enviado. */
  @Patch(':orderId/shipment')
  @Roles('store_owner', 'store_staff')
  updateShipment(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(orderShipmentInputSchema)) body: OrderShipmentInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.updateShipment(storeId, orderId, body, user);
  }

  /** Se abrió WhatsApp para recordarle el pago al cliente. */
  @Post(':orderId/payment-reminder')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  markReminded(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.markReminded(storeId, orderId, user);
  }

  /** «Dar 24 h más» a un pedido sin pagar. */
  @Post(':orderId/hold')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  extendHold(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.extendHold(storeId, orderId, user);
  }

  /** Qué puede devolver el cliente de un pedido entregado. */
  @Get(':orderId/returns/options')
  @Roles('store_owner', 'store_staff')
  returnOptions(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.returns.options(storeId, orderId);
  }

  /** Cambio o devolución. */
  @Post(':orderId/returns')
  @Roles('store_owner', 'store_staff')
  createReturn(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(orderReturnInputSchema)) body: OrderReturnInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.returns.create(storeId, orderId, body, user);
  }

  @Post(':orderId/notes')
  @Roles('store_owner', 'store_staff')
  addNote(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(orderNoteInputSchema)) body: OrderNoteInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.addNote(storeId, orderId, body, user);
  }
}
