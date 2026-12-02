import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { sizeGuideInputSchema, type SizeGuideInput } from '@o-stores/contracts';
import { Roles } from '../../auth/decorators';
import { ZodBody } from '../../common/zod-body.pipe';
import { SizeGuidesService } from './size-guides.service';

/** Guías de tallas (módulo apparel). Responde 404 si la tienda no tiene el módulo. */
@Controller('stores/:storeId/apparel/size-guides')
export class SizeGuidesController {
  constructor(private readonly guides: SizeGuidesService) {}

  @Get()
  @Roles('store_owner', 'store_staff')
  list(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.guides.list(storeId);
  }

  @Post()
  @Roles('store_owner', 'store_staff')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(sizeGuideInputSchema)) body: SizeGuideInput,
  ) {
    return this.guides.create(storeId, body);
  }

  @Get(':guideId')
  @Roles('store_owner', 'store_staff')
  get(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('guideId', ParseUUIDPipe) guideId: string,
  ) {
    return this.guides.get(storeId, guideId);
  }

  @Put(':guideId')
  @Roles('store_owner', 'store_staff')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('guideId', ParseUUIDPipe) guideId: string,
    @Body(new ZodBody(sizeGuideInputSchema)) body: SizeGuideInput,
  ) {
    return this.guides.update(storeId, guideId, body);
  }

  @Delete(':guideId')
  @HttpCode(204)
  @Roles('store_owner', 'store_staff')
  remove(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('guideId', ParseUUIDPipe) guideId: string,
  ) {
    return this.guides.remove(storeId, guideId);
  }
}
