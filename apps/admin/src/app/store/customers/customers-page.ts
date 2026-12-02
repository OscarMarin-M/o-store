import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { CUSTOMER_SORTS } from '@o-stores/contracts';
import { formatDay } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI, injectListState, listData } from '../../ui/ui';
import { CustomersApi } from './customers-api';

@Component({
  selector: 'os-customers-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './customers-page.html',
  styleUrl: './customers-page.scss',
})
export class CustomersPage {
  private readonly api = inject(CustomersApi);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly day = formatDay;

  protected readonly list = injectListState({
    sorts: CUSTOMER_SORTS,
    sort: 'createdAt',
    dir: 'desc',
    firstDir: { createdAt: 'desc', lastOrderAt: 'desc', totalSpent: 'desc' },
    filters: {},
  });

  protected readonly customers = listData(
    () => {
      const id = this.store()?.id;
      if (!id) return undefined;
      return {
        storeId: id,
        query: {
          q: this.list.q() || undefined,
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

  protected open(id: string): void {
    void this.router.navigate(['/tienda', this.store()?.id, 'clientes', id]);
  }
}
