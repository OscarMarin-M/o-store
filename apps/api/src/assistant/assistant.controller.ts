import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { cartLinkInputSchema, type AssistantPassDto, type CartLinkInput, type Role } from '@o-stores/contracts';
import type { Access, AuthedRequest, AuthUser } from '../auth/auth.types';
import { CurrentAccess, CurrentUser, Public, Roles } from '../auth/decorators';
import { NoRateLimit } from '../common/rate-limit';
import { ZodBody } from '../common/zod-body.pipe';
import { AppConfig } from '../config/app-config';
import { DatabaseService } from '../database/database.service';
import { readAssistantPass, signAssistantPass, type AssistantClaims } from './assistant-pass';
import { IntegrationsService } from './integrations.service';

/** Duración del pase del admin; el admin pide otro antes de que venza. */
const PASS_TTL_SECONDS = 15 * 60;

/** Pase para que el admin hable con Ota en nombre del usuario y su rol en la tienda. */
@Controller('stores/:storeId/assistant')
export class AssistantController {
  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
  ) {}

  @Post('pass')
  @HttpCode(200)
  @Roles('store_owner', 'store_staff')
  async pass(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @CurrentUser() user: AuthUser,
    @CurrentAccess() access: Access,
  ): Promise<AssistantPassDto> {
    const { assistantPublicUrl, assistantSecret } = this.config;
    if (!assistantPublicUrl || !assistantSecret) throw new ServiceUnavailableException('El asistente de WhatsApp no está configurado en el servidor');
    const store = await this.database.db
      .selectFrom('platform.stores')
      .select(['name', 'features'])
      .where('id', '=', storeId)
      .executeTakeFirstOrThrow();
    if (!access.isSuperAdmin && !store.features.includes('assistant')) {
      throw new ForbiddenException('WhatsApp con Ota no está activado en esta tienda. Pídelo a la plataforma');
    }
    const role: Role = access.isSuperAdmin
      ? 'super_admin'
      : (access.memberships.find((m) => m.storeId === storeId)?.role ?? 'store_staff');
    const { token, expiresAt } = await signAssistantPass(
      assistantSecret,
      { storeId, typ: 'admin', userId: user.id, role, storeName: store.name },
      PASS_TTL_SECONDS,
    );
    return { url: assistantPublicUrl, token, expiresAt: expiresAt.toISOString() };
  }
}

/** Solo el asistente, con un pase de su tienda, entra a /integrations/stores/:storeId. */
@Injectable()
export class IntegrationGuard implements CanActivate {
  constructor(private readonly config: AppConfig) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest & { assistantPass?: AssistantClaims }>();
    const secret = this.config.assistantSecret;
    const header = req.headers['authorization'];
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = secret && token ? await readAssistantPass(secret, token) : null;
    if (!claims) throw new UnauthorizedException('Pase de integración inválido');
    if (claims.storeId !== req.params['storeId']) throw new ForbiddenException('El pase es de otra tienda');
    req.assistantPass = claims;
    return true;
  }
}

@Controller('integrations/stores/:storeId')
@Public()
@NoRateLimit()
@UseGuards(IntegrationGuard)
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('info')
  info(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.integrations.info(storeId);
  }

  @Get('orders')
  orders(@Param('storeId', ParseUUIDPipe) storeId: string, @Query('phone') phone = '') {
    return this.integrations.ordersByPhone(storeId, String(phone).slice(0, 30));
  }

  @Post('cart-link')
  @HttpCode(200)
  cartLink(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(cartLinkInputSchema)) body: CartLinkInput) {
    return this.integrations.cartLink(storeId, body);
  }
}
