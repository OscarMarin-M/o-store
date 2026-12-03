import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { emblemRequestSchema, type EmblemRequest } from '@o-stores/contracts';
import { Roles } from '../../auth/decorators';
import { ZodBody } from '../../common/zod-body.pipe';
import { EmblemsService } from './emblems.service';

/** Generador de emblemas (módulo apparel). Responde 404 si la tienda no tiene el módulo. */
@Controller('stores/:storeId/apparel/emblems')
export class EmblemsController {
  constructor(private readonly emblems: EmblemsService) {}

  /** Si el generador está disponible (hay clave de Claude). Sin ella, el admin solo deja pegar SVG. */
  @Get('status')
  @Roles('store_owner', 'store_staff')
  status() {
    return { generator: this.emblems.available() };
  }

  /** Propuestas nuevas, o variaciones de una si llega `base`. Tarda de 30 s a 2 min. */
  @Post('generate')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  generate(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(emblemRequestSchema)) body: EmblemRequest,
  ) {
    return this.emblems.generate(storeId, body);
  }
}
