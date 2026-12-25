import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  promotionActiveSchema,
  promotionInputSchema,
  promotionPreviewSchema,
  promotionQuoteSchema,
  type PromotionInput,
  type PromotionPreviewInput,
  type PromotionQuoteInput,
} from '@o-stores/contracts';
import { Public, Roles } from '../auth/decorators';
import { RateLimit } from '../common/rate-limit';
import { ZodBody } from '../common/zod-body.pipe';
import { PromotionsService } from './promotions.service';

/** Promociones: las define el dueño; el equipo solo pregunta cuánto descuentan al vender. */
@Controller('stores/:storeId/promotions')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @Roles('store_owner')
  list(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.promotions.list(storeId);
  }

  @Post()
  @Roles('store_owner')
  create(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(promotionInputSchema)) body: PromotionInput) {
    return this.promotions.create(storeId, body);
  }

  /** Cuánto cuesta suelto lo elegido en el formulario. */
  @Post('preview')
  @HttpCode(200)
  @Roles('store_owner')
  preview(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(promotionPreviewSchema)) body: PromotionPreviewInput) {
    return this.promotions.preview(storeId, body.groups);
  }

  @Post('quote')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  quote(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(promotionQuoteSchema)) body: PromotionQuoteInput) {
    return this.promotions.quote(storeId, body);
  }

  @Get(':promotionId')
  @Roles('store_owner')
  get(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('promotionId', ParseUUIDPipe) id: string) {
    return this.promotions.get(storeId, id);
  }

  @Put(':promotionId')
  @Roles('store_owner')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('promotionId', ParseUUIDPipe) id: string,
    @Body(new ZodBody(promotionInputSchema)) body: PromotionInput,
  ) {
    return this.promotions.update(storeId, id, body);
  }

  @Patch(':promotionId/active')
  @Roles('store_owner')
  setActive(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('promotionId', ParseUUIDPipe) id: string,
    @Body(new ZodBody(promotionActiveSchema)) body: { active: boolean },
  ) {
    return this.promotions.setActive(storeId, id, body.active);
  }

  @Delete(':promotionId')
  @HttpCode(204)
  @Roles('store_owner')
  remove(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('promotionId', ParseUUIDPipe) id: string) {
    return this.promotions.remove(storeId, id);
  }
}

/** El carrito de la tienda pregunta su descuento en cada cambio: tope alto, solo contra abusos. */
@Public()
@UseGuards(ThrottlerGuard)
@Controller('public/stores/:storeId/promotions')
export class PublicPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Post('quote')
  @HttpCode(200)
  @RateLimit(240, 5000)
  quote(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(promotionQuoteSchema)) body: PromotionQuoteInput) {
    return this.promotions.quote(storeId, body, { public: true });
  }
}
