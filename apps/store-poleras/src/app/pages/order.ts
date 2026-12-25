import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, effect, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OrderStatus } from '@o-stores/contracts';
import { isApiError } from '@o-stores/contracts/errors';
import { formatOrderNumber } from '@o-stores/contracts/order-number';
import { normalizePaymentReference, paymentConcept } from '@o-stores/contracts/payment-reference';
import { whatsappLink } from '@o-stores/contracts/contact';
import { promotionLabel } from '@o-stores/contracts/promotion-text';
import { CatalogApi, DesignUploader, MyOrders, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from '../ui/icon';
import { CUSTOMER_STATUS, formatWhen } from '../ui/order-status';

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
  private readonly myOrders = inject(MyOrders);

  readonly token = input.required<string>();

  protected readonly money = formatBs;
  protected readonly promotionLabel = promotionLabel;
  protected readonly number = formatOrderNumber;
  protected readonly when = formatWhen;
  protected readonly statusLabel = CUSTOMER_STATUS;
  protected readonly copied = signal(false);
  /** Porcentaje de la subida del comprobante; null si no se está subiendo. */
  protected readonly progress = signal<number | null>(null);
  protected readonly proofError = signal<string | null>(null);
  protected readonly referenceError = signal<string | null>(null);
  /** Glosa que el cliente escribe en la transferencia («Pedido 0012»). */
  protected readonly concept = paymentConcept;
  protected readonly conceptCopied = signal(false);

  protected readonly order = resource({ params: () => this.token(), loader: ({ params }) => this.catalog.order(params) });

  /** N.º de transacción del comprobante; empieza con el ya enviado. */
  protected readonly reference = linkedSignal(() => this.order.value()?.paymentReference ?? '');
  /** Sin número no se sube el comprobante: es lo que la tienda busca en su banco. */
  protected readonly referenceReady = computed(() => normalizePaymentReference(this.reference()).length >= 4);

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

  constructor() {
    // Quien abre el enlace de su pedido (también en otro celular) lo ve luego en «Mis pedidos».
    effect(() => {
      const o = this.order.value();
      if (o && this.browser) this.myOrders.remember({ number: o.number, token: this.token(), createdAt: o.createdAt });
    });
  }

  /** Sube el comprobante directo a Storage y lo deja en el pedido. */
  protected async sendProof(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.browser) return;
    if (!this.referenceReady()) {
      this.referenceError.set('Escribe el n.º de transacción de tu comprobante');
      return;
    }
    this.referenceError.set(null);
    const problem = this.uploader.check(file);
    this.proofError.set(problem);
    if (problem) return;
    this.progress.set(0);
    try {
      const token = this.token();
      const path = await this.uploader.upload(file, (f) => this.progress.set(Math.round(f * 100)), `orders/${encodeURIComponent(token)}/proof-upload`).done;
      this.order.set(await this.catalog.submitProof(token, path, this.reference()));
    } catch (error) {
      const body = error instanceof HttpErrorResponse && isApiError(error.error) ? error.error : null;
      if (body?.fields?.['reference']) this.referenceError.set(`${body.fields['reference']}.`);
      else if (body) this.proofError.set(`${body.fields?.['path'] ?? body.message}.`);
      else this.proofError.set('No se pudo subir el comprobante. Revisa tu conexión y vuelve a intentarlo.');
    } finally {
      this.progress.set(null);
    }
  }

  protected async copyConcept(text: string): Promise<void> {
    if (!this.browser) return;
    try {
      await navigator.clipboard.writeText(text);
      this.conceptCopied.set(true);
      setTimeout(() => this.conceptCopied.set(false), 2500);
    } catch {
      // Sin portapapeles: la glosa se lee en pantalla.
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
