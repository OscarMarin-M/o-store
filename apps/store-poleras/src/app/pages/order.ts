import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatOrderNumber, type OrderStatus } from '@o-stores/contracts';
import { whatsappLink } from '@o-stores/contracts/contact';
import { CatalogApi, DesignUploader, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from '../ui/icon';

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
  imports: [RouterLink, SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order.html',
  styleUrl: './order.scss',
})
export class OrderPage {
  private readonly catalog = inject(CatalogApi);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly uploader = inject(DesignUploader);
  private readonly context = inject(StoreContext);

  readonly token = input.required<string>();

  protected readonly money = formatBs;
  protected readonly number = formatOrderNumber;
  protected readonly when = (iso: string) => dateTime.format(new Date(iso));
  protected readonly statusLabel = CUSTOMER_STATUS;
  protected readonly copied = signal(false);
  /** Porcentaje de la subida del comprobante; null si no se está subiendo. */
  protected readonly progress = signal<number | null>(null);
  protected readonly proofError = signal<string | null>(null);

  protected readonly order = resource({ params: () => this.token(), loader: ({ params }) => this.catalog.order(params) });

  /** Chat con la tienda, con un mensaje que ya dice de qué pedido se trata. */
  protected readonly contact = computed(() => {
    const o = this.order.value();
    const phone = this.context.store()?.whatsapp ?? null;
    if (!o) return null;
    const n = formatOrderNumber(o.number);
    const text =
      o.status !== 'pending_payment'
        ? `Hola, te escribo por mi pedido ${n}.`
        : o.proof
          ? `Hola, ya pagué mi pedido ${n} (${formatBs(o.total)}) y subí el comprobante.`
          : `Hola, hice el pedido ${n} a nombre de ${o.customerName}. Total: ${formatBs(o.total)}.`;
    return whatsappLink(phone, text);
  });

  protected readonly steps = computed(() => {
    const o = this.order.value();
    if (!o) return [];
    const flow: OrderStatus[] = ['pending_payment', 'paid', 'preparing', o.deliveryType === 'pickup' ? 'ready_for_pickup' : 'shipped', 'delivered'];
    const current = flow.indexOf(o.status);
    return flow.map((s, i) => ({ label: CUSTOMER_STATUS[s], state: i < current ? 'done' : i === current ? 'current' : 'next' }));
  });

  /** Sube el comprobante directo a Storage y lo deja en el pedido. */
  protected async sendProof(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.browser) return;
    const problem = this.uploader.check(file);
    this.proofError.set(problem);
    if (problem) return;
    this.progress.set(0);
    try {
      const token = this.token();
      const path = await this.uploader.upload(file, (f) => this.progress.set(Math.round(f * 100)), `orders/${encodeURIComponent(token)}/proof-upload`).done;
      this.order.set(await this.catalog.submitProof(token, path));
    } catch {
      this.proofError.set('No se pudo subir el comprobante. Revisa tu conexión y vuelve a intentarlo.');
    } finally {
      this.progress.set(null);
    }
  }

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
