import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  paymentQrUploadSchema,
  updatePaymentSettingsSchema,
  type PaymentQrUploadInput,
  type UpdatePaymentSettingsInput,
} from '@o-stores/contracts';
import { Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { PaymentsService } from './payments.service';

/** Admin › Pagos: QR del banco e instrucciones para pagar (solo el dueño). */
@Controller('stores/:storeId/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @Roles('store_owner')
  get(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.payments.get(storeId);
  }

  @Put()
  @Roles('store_owner')
  update(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(updatePaymentSettingsSchema)) body: UpdatePaymentSettingsInput,
  ) {
    return this.payments.update(storeId, body);
  }

  @Post('qr-upload')
  @Roles('store_owner')
  qrUpload(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodBody(paymentQrUploadSchema)) body: PaymentQrUploadInput,
  ) {
    return this.payments.createQrUpload(storeId, body.extension);
  }
}
