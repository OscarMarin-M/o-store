import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatOrderNumber, type OrderStatus } from '@o-stores/contracts';
import { CatalogApi, formatBs } from '@o-stores/storefront-core';

/** Cómo llama el cliente a cada estado (el admin usa sus propios nombres). */
const CUSTOMER_STATUS: Record<OrderStatus, string> = {
  pending_payment: 'Recibido, falta el pago',
  paid: 'Pagado',
  preparing: 'En preparación',
  ready_for_pickup: 'Listo para recoger',
  shipped: 'En camino',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

const dateTime = new Intl.DateTimeFormat('es-BO', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/La_Paz',
});

@Component({
  selector: 'sp-order',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order.html',
  styleUrl: './order.scss',
})
export class OrderPage {
  private readonly catalog = inject(CatalogApi);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly token = input.required<string>();

  protected readonly money = formatBs;
  protected readonly number = formatOrderNumber;
  protected readonly when = (iso: string) => dateTime.format(new Date(iso));
  protected readonly statusLabel = CUSTOMER_STATUS;
  protected readonly copied = signal(false);

  protected readonly order = resource({ params: () => this.token(), loader: ({ params }) => this.catalog.order(params) });

  protected readonly steps = computed(() => {
    const o = this.order.value();
    if (!o) return [];
    const flow: OrderStatus[] = ['pending_payment', 'paid', 'preparing', o.deliveryType === 'pickup' ? 'ready_for_pickup' : 'shipped', 'delivered'];
    const current = flow.indexOf(o.status);
    return flow.map((s, i) => ({ label: CUSTOMER_STATUS[s], state: i < current ? 'done' : i === current ? 'current' : 'next' }));
  });

  protected async copyLink(): Promise<void> {
    if (!this.browser) return;
    try {
      await navigator.clipboard.writeText(this.document.location.href);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2500);
    } catch {
      // Sin portapapeles: el enlace sigue en la barra de direcciones.
    }
  }
}
