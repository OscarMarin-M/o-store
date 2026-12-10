import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { AssistantNotifier } from './assistant-notifier.service';
import { AssistantController, IntegrationGuard, IntegrationsController } from './assistant.controller';
import { IntegrationsService } from './integrations.service';

/** Integración con Ota (whatsapp-assistant): pase del admin, rutas para el asistente y avisos de pedidos. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [AssistantController, IntegrationsController],
  providers: [IntegrationsService, IntegrationGuard, AssistantNotifier],
  exports: [AssistantNotifier],
})
export class AssistantModule {}
