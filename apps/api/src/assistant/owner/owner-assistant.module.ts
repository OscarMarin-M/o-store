import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CatalogModule } from '../../catalog/catalog.module';
import { OrdersModule } from '../../orders/orders.module';
import { ReportsModule } from '../../reports/reports.module';
import { IntegrationGuard } from '../assistant.controller';
import { OwnerIntegrationsController, OwnerPassGuard } from './owner-integrations.controller';
import { OwnerQueriesService } from './owner-queries.service';

/** «Ota para el dueño»: consultas de solo lectura por WhatsApp. Aparte de AssistantModule porque Pedidos ya depende de él. */
@Module({
  imports: [AuthModule, CatalogModule, OrdersModule, ReportsModule],
  controllers: [OwnerIntegrationsController],
  providers: [OwnerQueriesService, IntegrationGuard, OwnerPassGuard],
})
export class OwnerAssistantModule {}
