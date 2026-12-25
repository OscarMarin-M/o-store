import { Module } from '@nestjs/common';
import { AssistantModule } from '../assistant/assistant.module';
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
import { ReturnsService } from './returns.service';
import { PublicOrdersController } from './public-orders.controller';
import { PaymentsController } from '../payments/payments.controller';
import { PaymentsService } from '../payments/payments.service';
import { InventoryController } from '../inventory/inventory.controller';
import { PromotionsController, PublicPromotionsController } from '../promotions/promotions.controller';
import { PromotionsService } from '../promotions/promotions.service';
import { PurchasesController } from '../inventory/purchases.controller';
import { PurchasesService } from '../inventory/purchases.service';
import { InventoryService } from '../inventory/inventory.service';

/** Pedidos, clientes, entregas, cobros, promociones e inventario: todo pedido queda ligado a un cliente, a una forma de entrega y a su pago. */
@Module({
  imports: [AuthModule, CatalogModule, AssistantModule],
  controllers: [OrdersController, CustomersController, DeliveryController, PublicOrdersController, PaymentsController, InventoryController, PurchasesController, PromotionsController, PublicPromotionsController],
  providers: [OrdersService, ReturnsService, CustomersService, DeliveryService, DesignFilesService, OrdersExpiryJob, PaymentsService, InventoryService, PurchasesService, PromotionsService],
  exports: [OrdersService],
})
export class OrdersModule {}
