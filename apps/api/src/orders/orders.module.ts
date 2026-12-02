import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomersController } from '../customers/customers.controller';
import { CustomersService } from '../customers/customers.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/** Pedidos y clientes: van juntos porque todo pedido queda ligado a un cliente. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [OrdersController, CustomersController],
  providers: [OrdersService, CustomersService],
})
export class OrdersModule {}
