import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ExpensesController } from '../expenses/expenses.controller';
import { ExpensesService } from '../expenses/expenses.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Inicio, Reportes (solo leen pedidos, productos y gastos) y los gastos del negocio. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [ReportsController, ExpensesController],
  providers: [ReportsService, ExpensesService],
  exports: [ReportsService],
})
export class ReportsModule {}
