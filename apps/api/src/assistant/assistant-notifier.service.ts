import { Injectable, Logger } from '@nestjs/common';
import { ORDER_STATUS_LABELS, statusMessage, type OrderDto, type OStoresEvent } from '@o-stores/contracts';
import { AppConfig } from '../config/app-config';
import { DatabaseService } from '../database/database.service';
import { signAssistantPass } from './assistant-pass';

/**
 * Avisa a Ota de un cambio de estado de pedido para que escriba al cliente por
 * WhatsApp. Solo en tiendas con la opción «assistant». Nunca bloquea ni hace
 * fallar el cambio de estado: si el asistente no responde, queda en el registro
 * y el admin sigue ofreciendo «Avisar por WhatsApp» a mano.
 */
@Injectable()
export class AssistantNotifier {
  private readonly logger = new Logger(AssistantNotifier.name);

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
  ) {}

  orderStatusChanged(storeId: string, order: OrderDto): void {
    void this.send(storeId, order).catch((error: unknown) =>
      this.logger.warn(`No se pudo avisar a Ota del pedido ${order.number}: ${error instanceof Error ? error.message : error}`),
    );
  }

  private async send(storeId: string, order: OrderDto): Promise<void> {
    const { assistantUrl, assistantSecret } = this.config;
    if (!assistantUrl || !assistantSecret || !order.customerPhone) return;
    const store = await this.database.db
      .selectFrom('platform.stores')
      .select(['name', 'features'])
      .where('id', '=', storeId)
      .executeTakeFirst();
    if (!store?.features.includes('assistant')) return;
    const message = statusMessage(order, store.name);
    if (!message) return;
    const { token } = await signAssistantPass(assistantSecret, { storeId, typ: 'event' }, 60);
    const res = await fetch(`${assistantUrl}/events/ostores`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        // Una versión del pedido = un evento: si se reintenta, Ota no avisa dos veces.
        id: `${order.id}:${order.version}`,
        type: 'order.status_changed',
        order: {
          id: order.id,
          version: order.version,
          code: `#${String(order.number).padStart(4, '0')}`,
          status: order.status,
          statusText: ORDER_STATUS_LABELS[order.status],
          message,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
        },
      } satisfies OStoresEvent),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`el asistente respondió ${res.status}`);
  }
}
