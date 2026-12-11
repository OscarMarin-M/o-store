import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  savedEmblemInputSchema,
  savedEmblemRenameSchema,
  type SavedEmblemInput,
  type SavedEmblemRename,
} from '@o-stores/contracts';
import { Roles } from '../../auth/decorators';
import { ZodBody } from '../../common/zod-body.pipe';
import { EmblemLibraryService } from './emblem-library.service';

/** Biblioteca de emblemas (módulo apparel). Responde 404 si la tienda no tiene el módulo. */
@Controller('stores/:storeId/apparel/emblem-library')
export class EmblemLibraryController {
  constructor(private readonly library: EmblemLibraryService) {}

  @Get()
  @Roles('store_owner', 'store_staff')
  list(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.library.list(storeId);
  }

  @Post()
  @Roles('store_owner', 'store_staff')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(savedEmblemInputSchema)) body: SavedEmblemInput,
  ) {
    return this.library.create(storeId, body);
  }

  @Patch(':emblemId')
  @Roles('store_owner', 'store_staff')
  rename(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('emblemId', ParseUUIDPipe) emblemId: string,
    @Body(new ZodBody(savedEmblemRenameSchema)) body: SavedEmblemRename,
  ) {
    return this.library.rename(storeId, emblemId, body.name);
  }

  @Delete(':emblemId')
  @HttpCode(204)
  @Roles('store_owner', 'store_staff')
  archive(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('emblemId', ParseUUIDPipe) emblemId: string,
  ) {
    return this.library.archive(storeId, emblemId);
  }
}
