import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomersController } from '../customers/customers.controller';
import { CustomersService } from '../customers/customers.service';
import { DeliveryController } from '../delivery/delivery.controller';
import { DeliveryService } from '../delivery/delivery.service';
import { DesignFilesService } from './design-files.service';
import { OrdersExpiryJob } from './orders-expiry.job';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PublicOrdersController } from './public-orders.controller';

/** Pedidos, clientes y entregas: todo pedido queda ligado a un cliente y a una forma de entrega. */
@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [OrdersController, CustomersController, DeliveryController, PublicOrdersController],
  providers: [OrdersService, CustomersService, DeliveryService, DesignFilesService, OrdersExpiryJob],
})
export class OrdersModule {}
