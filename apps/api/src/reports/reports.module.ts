import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Inicio y Reportes: solo leen pedidos y productos. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
