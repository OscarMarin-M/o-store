import {
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import {
  ownerOrdersQuerySchema,
  ownerSalesQuerySchema,
  ownerStockQuerySchema,
  type OwnerAccessDto,
} from '@o-stores/contracts';
import type { z } from 'zod';
import { Public } from '../../auth/decorators';
import { NoRateLimit } from '../../common/rate-limit';
import { ZodBody } from '../../common/zod-body.pipe';
import { DatabaseService } from '../../database/database.service';
import type { AssistantClaims } from '../assistant-pass';
import { IntegrationGuard } from '../assistant.controller';
import { OwnerQueriesService } from './owner-queries.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Consultas del dueño por WhatsApp. Además del pase de la tienda (IntegrationGuard)
 * exige, en cada llamada y contra la base, que:
 * - el pase sea de tipo «owner» y diga qué usuario vinculó su número;
 * - ese usuario siga siendo dueño de la tienda (o super_admin);
 * - la tienda esté habilitada y tenga activas «WhatsApp con Ota» y «Ota para el dueño».
 * Así, quitarle la tienda a alguien o apagar la opción corta el acceso al instante,
 * sin depender de lo que recuerde el asistente.
 */
@Injectable()
export class OwnerPassGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ assistantPass?: AssistantClaims; params: Record<string, string> }>();
    const pass = req.assistantPass;
    if (!pass || pass.typ !== 'owner' || !pass.userId || !UUID.test(pass.userId)) {
      throw new ForbiddenException('Este pase no sirve para consultas del dueño');
    }
    const db = this.database.db;
    const [store, roles] = await Promise.all([
      db.selectFrom('platform.stores').select(['enabled', 'features']).where('id', '=', pass.storeId).executeTakeFirst(),
      db
        .selectFrom('platform.memberships')
        .select('role')
        .where('userId', '=', pass.userId)
        .where((eb) => eb.or([eb('storeId', '=', pass.storeId), eb('role', '=', 'super_admin')]))
        .execute(),
    ]);
    if (!store?.enabled) throw new ForbiddenException('La tienda está deshabilitada');
    if (!store.features.includes('assistant') || !store.features.includes('assistant_owner')) {
      throw new ForbiddenException('«Ota para el dueño» no está activado en esta tienda');
    }
    if (!roles.some((r) => r.role === 'store_owner' || r.role === 'super_admin')) {
      throw new ForbiddenException('Esta cuenta ya no es dueña de la tienda');
    }
    return true;
  }
}

@Controller('integrations/stores/:storeId/owner')
@Public()
@NoRateLimit()
@UseGuards(IntegrationGuard, OwnerPassGuard)
export class OwnerIntegrationsController {
  constructor(
    private readonly queries: OwnerQueriesService,
    private readonly database: DatabaseService,
  ) {}

  /** Lo llama Ota antes de responder: si falla, no gasta IA. */
  @Get('access')
  async access(@Param('storeId', ParseUUIDPipe) storeId: string): Promise<OwnerAccessDto> {
    const store = await this.database.db.selectFrom('platform.stores').select('name').where('id', '=', storeId).executeTakeFirstOrThrow();
    return { storeName: store.name };
  }

  @Get('overview')
  overview(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.queries.overview(storeId);
  }

  @Get('sales')
  sales(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(ownerSalesQuerySchema)) query: z.infer<typeof ownerSalesQuerySchema>,
  ) {
    return this.queries.sales(storeId, query.period);
  }

  @Get('orders')
  orders(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(ownerOrdersQuerySchema)) query: z.infer<typeof ownerOrdersQuerySchema>,
  ) {
    return this.queries.orderList(storeId, query.view, query.q);
  }

  @Get('orders/:number')
  order(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('number', ParseIntPipe) number: number) {
    return this.queries.order(storeId, number);
  }

  @Get('stock')
  stock(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(ownerStockQuerySchema)) query: z.infer<typeof ownerStockQuerySchema>,
  ) {
    return this.queries.stock(storeId, query.q);
  }
}
