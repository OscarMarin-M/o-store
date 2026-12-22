import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  checkoutInputSchema,
  designUploadSchema,
  orderLookupSchema,
  paymentProofSchema,
  paymentProofUploadSchema,
  type CheckoutInput,
  type DesignUploadInput,
  type OrderLookupInput,
  type PaymentProofInput,
  type PaymentProofUploadInput,
} from '@o-stores/contracts';
import { Public } from '../auth/decorators';
import { TenantDbService } from '../catalog/tenant-db.service';
import { NoRateLimit, RateLimit } from '../common/rate-limit';
import { ZodBody } from '../common/zod-body.pipe';
import { loadMethods } from '../delivery/delivery.service';
import { DesignFilesService } from './design-files.service';
import { OrdersService } from './orders.service';

/**
 * Compra en la tienda pública. Sin sesión: el cliente puede ser invitado, así que
 * las rutas que escriben llevan límite de peticiones por IP (common/rate-limit.ts).
 * Las lecturas no: el SSR de la tienda las pide desde su propia IP.
 */
@Public()
@UseGuards(ThrottlerGuard)
@Controller('public/stores/:storeId')
export class PublicOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly tenants: TenantDbService,
    private readonly designs: DesignFilesService,
  ) {}

  /** URL firmada para subir un diseño antes de comprar (solo tiendas habilitadas). */
  @Post('design-upload')
  @RateLimit(20, 100)
  async designUpload(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(designUploadSchema)) body: DesignUploadInput,
  ) {
    await this.tenants.forStore(storeId, { public: true });
    return this.designs.createUpload(storeId, body.extension);
  }

  /** Formas de entrega activas, con sus zonas y precios. */
  @Get('delivery-methods')
  @NoRateLimit()
  async deliveryMethods(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const { db } = await this.tenants.forStore(storeId, { public: true });
    return loadMethods(db, undefined, true);
  }

  @Post('checkout')
  @RateLimit(10, 30)
  checkout(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(checkoutInputSchema)) body: CheckoutInput,
  ) {
    return this.orders.checkout(storeId, body);
  }

  /**
   * «Mis pedidos»: resúmenes a partir de los enlaces guardados en el navegador.
   * POST para que los enlaces viajen en el cuerpo y no queden en registros de URL.
   */
  @Post('orders/lookup')
  @HttpCode(200)
  @RateLimit(30, 300)
  lookup(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(orderLookupSchema)) body: OrderLookupInput,
  ) {
    return this.orders.lookup(storeId, body.tokens);
  }

  /** El pedido con su enlace privado (el token no es adivinable: 192 bits). */
  @Get('orders/:token')
  @NoRateLimit()
  order(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('token') token: string) {
    return this.orders.publicOrder(storeId, token.slice(0, 64));
  }

  /** URL firmada para subir el comprobante de pago del pedido. */
  @Post('orders/:token/proof-upload')
  @HttpCode(200)
  @RateLimit(10, 40)
  proofUpload(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('token') token: string,
    @Body(new ZodBody(paymentProofUploadSchema)) body: PaymentProofUploadInput,
  ) {
    return this.orders.proofUpload(storeId, token, body.extension);
  }

  /** Guarda el comprobante ya subido; la tienda lo revisa antes de marcar el pago. */
  @Post('orders/:token/proof')
  @HttpCode(200)
  @RateLimit(10, 40)
  proof(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('token') token: string,
    @Body(new ZodBody(paymentProofSchema)) body: PaymentProofInput,
  ) {
    return this.orders.submitProof(storeId, token, body.path, body.reference);
  }
}
