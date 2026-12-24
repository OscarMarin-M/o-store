import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  PlatformController,
  PublicStoresController,
  StoresController,
} from './stores.controller';
import { PlanNoticeController, PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { StoresService } from './stores.service';

@Module({
  imports: [AuthModule],
  controllers: [StoresController, PublicStoresController, PlatformController, PlansController, PlanNoticeController],
  providers: [StoresService, PlansService],
})
export class StoresModule {}
