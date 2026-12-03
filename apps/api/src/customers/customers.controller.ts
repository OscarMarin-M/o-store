import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  customerInputSchema,
  customerListQuerySchema,
  type CustomerInput,
  type CustomerListQuery,
} from '@o-stores/contracts';
import { Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { CustomersService } from './customers.service';

/** Clientes de la tienda. El personal también los usa, al registrar pedidos. */
/** El personal busca y lee clientes desde el pedido; crear y editar fichas es del dueño. */
@Controller('stores/:storeId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Roles('store_owner', 'store_staff')
  list(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(customerListQuerySchema)) query: CustomerListQuery,
  ) {
    return this.customers.list(storeId, query);
  }

  @Post()
  @Roles('store_owner')
  create(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(customerInputSchema)) body: CustomerInput,
  ) {
    return this.customers.create(storeId, body);
  }

  @Get(':customerId')
  @Roles('store_owner', 'store_staff')
  get(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
  ) {
    return this.customers.get(storeId, customerId);
  }

  @Put(':customerId')
  @Roles('store_owner')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body(new ZodBody(customerInputSchema)) body: CustomerInput,
  ) {
    return this.customers.update(storeId, customerId, body);
  }
}
