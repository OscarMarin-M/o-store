import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  moduleFiltersSchema,
  storefrontQuerySchema,
  type ModuleFilterValues,
  type StorefrontQuery,
} from '@o-stores/contracts';
import { Public } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { StorefrontService } from './storefront.service';

/** Catálogo de la tienda pública (sin sesión). */
@Public()
@Controller('public/stores/:storeId')
export class StorefrontController {
  constructor(private readonly storefront: StorefrontService) {}

  @Get('products')
  products(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(storefrontQuerySchema)) query: StorefrontQuery,
    // Filtros de los módulos (apparel.fit=unisex…), del mismo query string.
    @Query(new ZodBody(moduleFiltersSchema)) filters: ModuleFilterValues,
  ) {
    return this.storefront.products(storeId, query, filters);
  }

  @Get('products/:slug')
  product(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('slug') slug: string) {
    return this.storefront.product(storeId, slug.slice(0, 200));
  }

  @Get('categories')
  categories(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.storefront.categories(storeId);
  }
}
