import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { type DeliveryMethodDto } from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from '../orders/orders-api';
import { DeliveryApi, priceSummary } from './delivery-api';

/** Entregas: lo que hay por entregar y las formas de entrega que ofrece la tienda. */
@Component({
  selector: 'os-delivery-page',
  imports: [MatButtonModule, MatSlideToggleModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-page.html',
  styleUrl: './delivery-page.scss',
})
export class DeliveryPage {
  private readonly api = inject(DeliveryApi);
  private readonly ordersApi = inject(OrdersApi);
  private readonly stores = inject(StoresService);
  private readonly auth = inject(AuthService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly summary = (m: DeliveryMethodDto) => priceSummary(m, this.money);

  protected readonly methods = signal<DeliveryMethodDto[]>([]);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly message = signal<string | null>(null);
  protected readonly busy = signal(false);
  /** Pedidos pagados o en camino que falta entregar. */
  protected readonly toDeliver = signal<number | null>(null);

  /** Cambiar formas de entrega es del dueño; el personal las ve. */
  protected readonly canEdit = computed(() => {
    const store = this.store();
    const role = store ? this.auth.roleIn(store.id) : null;
    return role === 'store_owner' || role === 'super_admin';
  });

  constructor() {
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  protected async setActive(method: DeliveryMethodDto, active: boolean): Promise<void> {
    await this.save(method.id, { ...this.input(method), active });
  }

  /** Sube o baja una forma: el orden es el que ve el cliente al pagar. */
  protected async move(index: number, delta: -1 | 1): Promise<void> {
    const store = this.store();
    const list = [...this.methods()];
    const target = index + delta;
    if (!store || target < 0 || target >= list.length || this.busy()) return;
    [list[index], list[target]] = [list[target], list[index]];
    this.methods.set(list);
    this.busy.set(true);
    try {
      this.methods.set(await this.api.reorder(store.id, list.map((m) => m.id)));
    } catch (error) {
      this.message.set(apiMessage(error, 'No se pudo cambiar el orden.'));
      await this.load(store.id);
    } finally {
      this.busy.set(false);
    }
  }

  protected async load(storeId: string): Promise<void> {
    this.status.set('loading');
    this.ordersApi
      .list(storeId, { view: 'to_deliver', pageSize: 25 })
      .then((page) => this.toDeliver.set(page.total), () => this.toDeliver.set(null));
    try {
      this.methods.set(await this.api.list(storeId));
      this.status.set('ready');
    } catch (error) {
      this.message.set(apiMessage(error, 'No se pudieron cargar las formas de entrega.'));
      this.status.set('error');
    }
  }

  private async save(id: string, input: ReturnType<DeliveryPage['input']>): Promise<void> {
    const store = this.store();
    if (!store) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      const saved = await this.api.update(store.id, id, input);
      this.methods.update((list) => list.map((m) => (m.id === id ? saved : m)));
    } catch (error) {
      this.message.set(apiMessage(error, 'No se pudo guardar el cambio.'));
    } finally {
      this.busy.set(false);
    }
  }

  private input(m: DeliveryMethodDto) {
    return {
      name: m.name,
      type: m.type,
      description: m.description,
      pickupAddress: m.pickupAddress,
      price: m.price,
      freeFrom: m.freeFrom,
      asksCity: m.asksCity,
      asksCarrier: m.asksCarrier,
      active: m.active,
      zones: m.zones.map((z) => ({ id: z.id, name: z.name, price: z.price })),
    };
  }
}
