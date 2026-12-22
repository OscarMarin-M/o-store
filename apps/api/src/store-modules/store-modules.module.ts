import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { BlankPricesController } from './apparel/blank-prices.controller';
import { BlankPricesService } from './apparel/blank-prices.service';
import { EmblemLibraryController } from './apparel/emblem-library.controller';
import { EmblemLibraryService } from './apparel/emblem-library.service';
import { EmblemsController } from './apparel/emblems.controller';
import { EmblemsService } from './apparel/emblems.service';
import { SizeGuidesController } from './apparel/size-guides.controller';
import { SizeGuidesService } from './apparel/size-guides.service';

/**
 * Rutas propias de los módulos de tienda (lo que no cabe en los campos genéricos
 * de producto). Los campos de producto de cada módulo no necesitan nada aquí:
 * los resuelve module-data.ts a partir de su definición.
 */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [SizeGuidesController, EmblemsController, EmblemLibraryController, BlankPricesController],
  providers: [SizeGuidesService, EmblemsService, EmblemLibraryService, BlankPricesService],
})
export class StoreModulesModule {}
