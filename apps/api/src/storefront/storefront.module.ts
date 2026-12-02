import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { StorefrontController } from './storefront.controller';
import { StorefrontService } from './storefront.service';

/** Lo que leen las tiendas públicas: catálogo, fichas y categorías. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [StorefrontController],
  providers: [StorefrontService],
})
export class StorefrontModule {}
