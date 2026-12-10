import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  PlatformController,
  PublicStoresController,
  StoresController,
} from './stores.controller';
import { StoresService } from './stores.service';

@Module({
  imports: [AuthModule],
  controllers: [StoresController, PublicStoresController, PlatformController],
  providers: [StoresService],
})
export class StoresModule {}
