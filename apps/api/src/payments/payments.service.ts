import { BadRequestException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { PaymentSettingsDto, UpdatePaymentSettingsInput } from '@o-stores/contracts';
import { fieldError } from '@o-stores/contracts';
import { randomUUID } from 'node:crypto';
import { TenantDbService } from '../catalog/tenant-db.service';
import { AppConfig, STORE_ASSETS_BUCKET } from '../config/app-config';
import { SUPABASE_ADMIN, type SupabaseAdmin } from '../database/database.module';

/**
 * Cobros de la tienda. Hoy: pago con QR manual (la imagen del QR del banco y
 * unas instrucciones). Más adelante, aquí irá la pasarela de pago.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly tenants: TenantDbService,
    private readonly config: AppConfig,
    @Inject(SUPABASE_ADMIN) private readonly supabase: SupabaseAdmin,
  ) {}

  /** Carpeta pública de los QR de una tienda. */
  static qrPrefix(storeId: string): string {
    return `${storeId}/payments/`;
  }

  async get(storeId: string): Promise<PaymentSettingsDto> {
    const { db } = await this.tenants.forStore(storeId);
    const row = await db
      .selectFrom('settings')
      .select(['paymentQrPath', 'paymentInstructions'])
      .executeTakeFirstOrThrow();
    return {
      qrPath: row.paymentQrPath,
      qrUrl: this.config.publicAssetUrl(row.paymentQrPath),
      instructions: row.paymentInstructions,
    };
  }

  async update(storeId: string, input: UpdatePaymentSettingsInput): Promise<PaymentSettingsDto> {
    const { db } = await this.tenants.forStore(storeId);
    if (input.qrPath !== null && (!input.qrPath.startsWith(PaymentsService.qrPrefix(storeId)) || input.qrPath.includes('..'))) {
      throw new BadRequestException(fieldError('qrPath', 'Vuelve a subir la imagen del QR'));
    }
    await db
      .updateTable('settings')
      .set({ paymentQrPath: input.qrPath, paymentInstructions: input.instructions, updatedAt: new Date() })
      .execute();
    return this.get(storeId);
  }

  /** URL firmada para subir la imagen del QR (bucket público store-assets). */
  async createQrUpload(storeId: string, extension: string) {
    await this.tenants.forStore(storeId);
    const path = `${PaymentsService.qrPrefix(storeId)}${randomUUID()}.${extension}`;
    const { data, error } = await this.supabase.storage.from(STORE_ASSETS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new InternalServerErrorException('No se pudo preparar la subida del QR');
    return { path: data.path, signedUrl: data.signedUrl };
  }
}
