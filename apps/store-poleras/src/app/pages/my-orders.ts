import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OrderSummaryDto } from '@o-stores/contracts';
import { formatOrderNumber } from '@o-stores/contracts/order-number';
import { whatsappLink } from '@o-stores/contracts/contact';
import { CatalogApi, MyOrders, StoreContext, formatBs } from '@o-stores/storefront-core';
import { CUSTOMER_STATUS, formatDay, formatWhen } from '../ui/order-status';

/** Pedidos terminados: se pueden quitar de la lista. */
const FINISHED = new Set(['delivered', 'cancelled']);

/**
 * «Mis pedidos» de un invitado: los que hizo (o abrió) desde este navegador, con
 * su estado al día. Sin cuenta: cada pedido se recuerda por su enlace privado.
 */
@Component({
  selector: 'sp-my-orders',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './my-orders.html',
  styleUrl: './my-orders.scss',
})
export class MyOrdersPage {
  private readonly catalog = inject(CatalogApi);
  private readonly myOrders = inject(MyOrders);
  private readonly context = inject(StoreContext);

  protected readonly money = formatBs;
  protected readonly number = formatOrderNumber;
  protected readonly when = formatWhen;
  protected readonly day = formatDay;
  protected readonly statusLabel = CUSTOMER_STATUS;
  protected readonly finished = FINISHED;

  protected readonly state = signal<'loading' | 'ready' | 'empty' | 'error'>('loading');
  protected readonly orders = signal<OrderSummaryDto[]>([]);

  /** Para quien pidió desde otro celular y perdió el enlace. */
  protected readonly lost = computed(() =>
    whatsappLink(this.context.store()?.whatsapp ?? null, 'Hola, hice un pedido y perdí el enlace para verlo. Lo hice a nombre de '),
  );

  constructor() {
    // Los enlaces viven en este navegador: se leen cuando la página ya está en él.
    afterNextRender(() => void this.load());
  }

  protected forget(token: string): void {
    this.myOrders.remove([token]);
    this.orders.update((list) => list.filter((o) => o.token !== token));
    if (!this.orders().length) this.state.set('empty');
  }

  protected async load(): Promise<void> {
    this.myOrders.load();
    const saved = this.myOrders.orders();
    if (!saved.length) {
      this.state.set('empty');
      return;
    }
    this.state.set('loading');
    try {
      const found = await this.catalog.lookupOrders(saved.map((o) => o.token));
      // Un enlace que ya no lleva a ningún pedido se olvida.
      const known = new Set(found.map((o) => o.token));
      this.myOrders.remove(saved.filter((o) => !known.has(o.token)).map((o) => o.token));
      this.orders.set(found);
      this.state.set(found.length ? 'ready' : 'empty');
    } catch {
      this.state.set('error');
    }
  }
}
