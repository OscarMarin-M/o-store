import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AssistantModule } from '../assistant/assistant.module';
import { OwnerAssistantModule } from '../assistant/owner/owner-assistant.module';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DatabaseModule } from '../database/database.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { ReportsModule } from '../reports/reports.module';
import { StorefrontModule } from '../storefront/storefront.module';
import { StoreModulesModule } from '../store-modules/store-modules.module';
import { StoresModule } from '../stores/stores.module';
import { RATE_LIMIT_OPTIONS } from '../common/rate-limit';
import { AppController } from './app.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot(RATE_LIMIT_OPTIONS),
    DatabaseModule, AuthModule, StoresModule, MembershipsModule, CatalogModule, StoreModulesModule, OrdersModule, ReportsModule, StorefrontModule, AssistantModule, OwnerAssistantModule],
  controllers: [AppController],
})
export class AppModule {}
