import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { blankPriceMatchSchema, blankPricesInputSchema, type BlankPriceMatchInput, type BlankPricesInput } from '@o-stores/contracts';
import { Roles } from '../../auth/decorators';
import { ZodBody } from '../../common/zod-body.pipe';
import { BlankPricesService } from './blank-prices.service';

/** Precios de prendas lisas (módulo apparel). Solo el dueño: son costos. 404 sin el módulo. */
@Controller('stores/:storeId/apparel/blank-prices')
export class BlankPricesController {
  constructor(private readonly prices: BlankPricesService) {}

  @Get()
  @Roles('store_owner')
  list(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.prices.list(storeId);
  }

  /** Guarda o actualiza los precios del lote (los demás no cambian; sin precios, se borra). */
  @Patch()
  @Roles('store_owner')
  upsert(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(blankPricesInputSchema)) body: BlankPricesInput) {
    return this.prices.upsert(storeId, body.rows);
  }

  /** Para Compras por lote: prenda, talla, color y precios guardados de cada línea. */
  @Post('match')
  @HttpCode(200)
  @Roles('store_owner')
  match(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(blankPriceMatchSchema)) body: BlankPriceMatchInput) {
    return this.prices.match(storeId, body);
  }
}
