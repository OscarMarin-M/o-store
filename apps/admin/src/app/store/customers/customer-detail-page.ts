import { INVOICING_ENABLED } from '@o-stores/contracts/invoicing';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import {
  ORDER_STATUS_LABELS,
  formatOrderNumber,
  whatsappNumber,
  type CustomerDto,
  type OrderListItemDto,
} from '@o-stores/contracts';
import { formatDateTime, formatDay } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { OrdersApi, STATUS_TONES } from '../orders/orders-api';
import { CustomersApi } from './customers-api';
import { ListMemory } from '../../core/list-memory';
import { AdminTitleStrategy } from '../../core/title.strategy';

@Component({
  selector: 'os-customer-detail-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './customer-detail-page.html',
  styleUrl: './customer-detail-page.scss',
})
export class CustomerDetailPage {
  /** Factura oculta hasta conectar la del SIN. */
  protected readonly invoicing = INVOICING_ENABLED;
  private readonly api = inject(CustomersApi);
  private readonly pageTitle = inject(AdminTitleStrategy);
  protected readonly lists = inject(ListMemory);
  private readonly ordersApi = inject(OrdersApi);
  private readonly stores = inject(StoresService);

  readonly customerId = input.required<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly statusLabels = ORDER_STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly day = formatDay;
  protected readonly when = formatDateTime;
  protected readonly orderNumber = formatOrderNumber;

  protected readonly customer = signal<CustomerDto | null>(null);
  protected readonly orders = signal<OrderListItemDto[]>([]);
  protected readonly orderTotal = signal(0);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('loading');

  protected readonly whatsapp = computed(() => {
    const c = this.customer();
    const number = whatsappNumber(c?.phone ?? null);
    return c && number ? `https://wa.me/${number}?text=${encodeURIComponent(`Hola ${c.name}, te escribimos de ${this.store()?.name ?? ''}.`)}` : null;
  });

  constructor() {
    // La pestaña lleva el nombre del cliente.
    effect(() => {
      const c = this.customer();
      if (c) untracked(() => this.pageTitle.setPage(c.name));
    });
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const customerId = this.customerId();
      if (id) untracked(() => void this.load(id, customerId));
    });
  }

  private async load(storeId: string, customerId: string): Promise<void> {
    this.loadState.set('loading');
    try {
      const [customer, orders] = await Promise.all([
        this.api.get(storeId, customerId),
        this.ordersApi.list(storeId, { customerId, view: 'all', pageSize: 25, sort: 'createdAt', dir: 'desc' }),
      ]);
      this.customer.set(customer);
      this.orders.set(orders.items);
      this.orderTotal.set(orders.total);
      this.loadState.set('ready');
    } catch {
      this.loadState.set('error');
    }
  }
}
