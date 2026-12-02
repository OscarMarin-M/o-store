import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { checkoutInputSchema, type CheckoutInput } from '@o-stores/contracts';
import { Public } from '../auth/decorators';
import { TenantDbService } from '../catalog/tenant-db.service';
import { ZodBody } from '../common/zod-body.pipe';
import { loadMethods } from '../delivery/delivery.service';
import { OrdersService } from './orders.service';

/**
 * Compra en la tienda pública. Sin sesión: el cliente puede ser invitado.
 * Pendiente antes de producción: límite de peticiones por IP en checkout.
 */
@Public()
@Controller('public/stores/:storeId')
export class PublicOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly tenants: TenantDbService,
  ) {}

  /** Formas de entrega activas, con sus zonas y precios. */
  @Get('delivery-methods')
  async deliveryMethods(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    return loadMethods(db, undefined, true);
  }

  @Post('checkout')
  checkout(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(checkoutInputSchema)) body: CheckoutInput,
  ) {
    return this.orders.checkout(storeId, body);
  }

  /** El pedido con su enlace privado (el token no es adivinable: 192 bits). */
  @Get('orders/:token')
  order(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('token') token: string) {
    return this.orders.publicOrder(storeId, token.slice(0, 64));
  }
}
