import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { TenantDbService } from '../catalog/tenant-db.service';
import { OrdersService } from './orders.service';

const EVERY_MS = 10 * 60_000;

/**
 * Cada 10 minutos cancela los pedidos online que no se pagaron a tiempo (ver
 * Ajustes › pedidos sin pagar). Con varias copias de la API a la vez, la
 * transacción por pedido evita cancelar dos veces el mismo.
 */
@Injectable()
export class OrdersExpiryJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OrdersExpiryJob.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    private readonly orders: OrdersService,
    private readonly tenants: TenantDbService,
  ) {}

  onApplicationBootstrap(): void {
    // Las tareas de CLI (migrar, dar super_admin) no deben quedarse esperando.
    if (process.argv.some((arg) => arg.startsWith('--'))) return;
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const store of await this.tenants.enabledStores()) {
        try {
          await this.orders.expireUnpaid(store.id);
        } catch (error) {
          // Una tienda sin migrar no frena a las demás.
          this.logger.warn(`No se pudieron vencer los pedidos de ${store.id}: ${String(error)}`);
        }
      }
    } catch (error) {
      // Sin conexión con la base no hay lista de tiendas: se intenta en la próxima vuelta.
      // Nadie espera a run(), así que un error sin capturar aquí cerraría la API.
      this.logger.warn(`No se pudieron revisar los pedidos sin pagar: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
