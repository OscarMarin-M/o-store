import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  DELIVERY_TYPE_LABELS,
  ORDER_SORTS,
  ORDER_STATUS_LABELS,
  formatOrderNumber,
  type OrderView,
} from '@o-stores/contracts';
import { formatDateTime } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { onOrderNews } from '../../core/order-alerts.service';
import { OS_UI, injectListState, listData } from '../../ui/ui';
import { OrdersApi, STATUS_TONES, VIEW_FILTERS } from './orders-api';

@Component({
  selector: 'os-orders-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './orders-page.html',
  styleUrl: './orders-page.scss',
})
export class OrdersPage {
  private readonly api = inject(OrdersApi);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly statusLabels = ORDER_STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly deliveryLabels = DELIVERY_TYPE_LABELS;
  protected readonly views = VIEW_FILTERS;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly when = formatDateTime;
  protected readonly orderNumber = formatOrderNumber;

  protected readonly list = injectListState({
    sorts: ORDER_SORTS,
    sort: 'createdAt',
    dir: 'desc',
    firstDir: { createdAt: 'desc', number: 'desc', total: 'desc' },
    // cliente: id de un cliente (desde su ficha); vacío = todos.
    filters: { vista: 'open' as OrderView, cliente: '' },
  });

  protected readonly orders = listData(
    () => {
      const id = this.store()?.id;
      if (!id) return undefined;
      return {
        storeId: id,
        query: {
          q: this.list.q() || undefined,
          view: this.list.filters().vista,
          customerId: this.list.filters().cliente || undefined,
          page: this.list.page(),
          pageSize: this.list.pageSize(),
          sort: this.list.sort(),
          dir: this.list.dir(),
        },
      };
    },
    ({ storeId, query }) => this.api.list(storeId, query),
    { state: this.list },
  );

  protected readonly viewLabel = computed(
    () => this.views.find((v) => v.value === this.list.filters().vista)?.label.toLowerCase() ?? '',
  );

  constructor() {
    onOrderNews(() => this.orders.reload());
  }

  protected open(id: string): void {
    void this.router.navigate(['/tienda', this.store()?.id, 'pedidos', id]);
  }
}
