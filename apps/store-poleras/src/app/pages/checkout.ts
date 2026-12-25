import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
// El pago sí valida con zod el mismo esquema que la API.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import {
  BOLIVIA_DEPARTMENTS,
  checkoutInputSchema,
  deliveryCost,
  isApiError,
  issuesToFields,
  missingAddressText,
  type DeliveryMethodDto,
} from '@o-stores/contracts';
import { Cart, CatalogApi, MyOrders, SfPhoto, StoreContext, formatBs } from '@o-stores/storefront-core';
import { promotionLabel } from '@o-stores/contracts/promotion-text';
import { INVOICING_ENABLED } from '@o-stores/contracts/invoicing';

interface Contact {
  name: string;
  phone: string;
  email: string;
  city: string;
  carrier: string;
  address: string;
}

const emptyContact = (): Contact => ({ name: '', phone: '', email: '', city: '', carrier: '', address: '' });

@Component({
  selector: 'sp-checkout',
  imports: [RouterLink, SfPhoto],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './checkout.html',
  styleUrl: './checkout.scss',
})
export class CheckoutPage {
  protected readonly cart = inject(Cart);
  private readonly catalog = inject(CatalogApi);
  private readonly context = inject(StoreContext);
  private readonly myOrders = inject(MyOrders);
  private readonly router = inject(Router);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly money = formatBs;
  protected readonly promotionLabel = promotionLabel;
  protected readonly departments = BOLIVIA_DEPARTMENTS;
  protected readonly methods = resource({ loader: () => this.catalog.deliveryMethods() });

  protected readonly contact = signal<Contact>(emptyContact());
  protected readonly methodId = signal<string | null>(null);
  protected readonly zoneId = signal<string | null>(null);
  /** Factura oculta hasta conectar la del SIN (`INVOICING_ENABLED`). */
  protected readonly invoicing = INVOICING_ENABLED;
  protected readonly wantsInvoice = signal(false);
  protected readonly billingDocument = signal('');
  protected readonly billingName = signal('');
  protected readonly note = signal('');

  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly sending = signal(false);

  protected readonly method = computed<DeliveryMethodDto | null>(
    () => this.methods.value()?.find((m) => m.id === this.methodId()) ?? null,
  );
  /** null = falta elegir forma o zona. */
  protected readonly shipping = computed(() => {
    const m = this.method();
    return m ? deliveryCost(m, this.zoneId(), this.cart.subtotal()) : null;
  });
  protected readonly total = computed(() => Math.round((this.cart.total() + (this.shipping() ?? 0)) * 100) / 100);

  constructor() {
    this.cart.refreshPromotions();
    // Datos recordados de la compra anterior en esta tienda.
    effect(() => {
      const id = this.context.id();
      if (!this.browser || !id) return;
      try {
        const saved = JSON.parse(localStorage.getItem(this.contactKey(id)) ?? 'null') as Partial<Contact> | null;
        if (saved) this.contact.set({ ...emptyContact(), ...saved });
      } catch {
        // Sin datos guardados.
      }
    });
    // Con una sola forma de entrega, ya viene elegida.
    effect(() => {
      const list = this.methods.value();
      if (list?.length === 1 && !this.methodId()) this.pickMethod(list[0]);
    });
  }

  protected methodPrice(m: DeliveryMethodDto): string {
    if (m.type === 'pickup') return 'Gratis';
    if (m.asksCarrier) return m.price ? `${formatBs(m.price)} + flete` : 'Flete por pagar';
    const free = m.freeFrom !== null && this.cart.subtotal() >= m.freeFrom;
    if (free) return 'Gratis con tu compra';
    if (m.zones.length) {
      const prices = m.zones.map((z) => z.price);
      const min = Math.min(...prices);
      return min === Math.max(...prices) ? formatBs(min) : `Desde ${formatBs(min)}`;
    }
    return m.price ? formatBs(m.price) : 'Gratis';
  }

  protected pickMethod(m: DeliveryMethodDto): void {
    this.methodId.set(m.id);
    this.zoneId.set(m.zones.length === 1 ? m.zones[0].id : null);
    this.clear('deliveryMethodId');
  }

  protected setContact(field: keyof Contact, value: string): void {
    this.contact.update((c) => ({ ...c, [field]: value }));
    const key = {
      name: 'customerName',
      phone: 'customerPhone',
      email: 'customerEmail',
      city: 'deliveryCity',
      carrier: 'deliveryCarrier',
      address: 'deliveryAddress',
    }[field];
    this.clear(key);
  }

  protected clear(key: string): void {
    if (this.errors()[key]) {
      this.errors.update((all) => {
        const rest = { ...all };
        delete rest[key];
        return rest;
      });
    }
  }

  protected async submit(): Promise<void> {
    if (this.sending() || !this.cart.lines().length) return;
    const c = this.contact();
    const m = this.method();
    const delivery = m?.type === 'delivery';
    const parsed = checkoutInputSchema.safeParse({
      customerName: c.name,
      customerPhone: c.phone,
      customerEmail: c.email,
      billingDocument: this.wantsInvoice() ? this.billingDocument() : '',
      billingName: this.wantsInvoice() ? this.billingName() : '',
      deliveryMethodId: this.methodId() ?? undefined,
      deliveryZoneId: m?.zones.length ? this.zoneId() : null,
      deliveryCity: delivery ? c.city : '',
      deliveryCarrier: delivery && m.asksCarrier ? c.carrier : '',
      deliveryAddress: delivery ? c.address : '',
      customerNote: this.note(),
      origin: this.cart.origin(),
      items: this.cart.items(),
      expectedDiscount: this.cart.discount(),
    });
    const extra: Record<string, string> = {};
    if (m?.zones.length && !this.zoneId()) extra['deliveryZoneId'] = 'Elige tu zona';
    if (delivery && m.asksCity && !c.city.trim()) extra['deliveryCity'] = 'Elige el departamento';
    if (delivery && m.asksCarrier && !c.carrier.trim()) extra['deliveryCarrier'] = 'Escribe la empresa de transporte';
    if (delivery && !c.address.trim()) extra['deliveryAddress'] = missingAddressText(m.asksCarrier);
    if (!parsed.success || Object.keys(extra).length) {
      this.show({ ...(parsed.success ? {} : issuesToFields(parsed.error.issues, 2)), ...extra });
      return;
    }

    this.sending.set(true);
    this.message.set(null);
    try {
      const result = await this.catalog.checkout(parsed.data);
      const id = this.context.id();
      if (this.browser) localStorage.setItem(this.contactKey(id), JSON.stringify(c));
      this.myOrders.save({ number: result.order.number, token: result.accessToken, createdAt: result.order.createdAt });
      this.cart.clear();
      await this.router.navigate(['/pedido', result.accessToken], { replaceUrl: true });
    } catch (error) {
      const body = error instanceof HttpErrorResponse && isApiError(error.error) ? error.error : null;
      // Una promoción terminó mientras compraba: se vuelve a pedir para que vea el total nuevo.
      if (body?.statusCode === 409) this.cart.refreshPromotions();
      if (body?.fields) this.show(trim(body.fields));
      // Sin respuesta clara (sin red o un 502 a medio camino) el pedido pudo llegar: reintentar no lo duplica.
      else this.message.set(body && body.statusCode < 502 ? `${body.message}.` : 'No pudimos confirmar tu pedido. Revisa tu conexión y vuelve a intentarlo: si ya llegó, no se repite.');
    } finally {
      this.sending.set(false);
    }
  }

  /** Un error de producto del carrito (items.2) se muestra en su línea. */
  protected lineError(index: number): string | null {
    return this.errors()[`items.${index}`] ?? null;
  }

  private show(fields: Record<string, string>): void {
    this.errors.set(fields);
    this.message.set('Revisa los datos marcados.');
  }

  private contactKey(storeId: string): string {
    return `o-stores:contact:${storeId}`;
  }
}

/** items.2.quantity → items.2; el resto, por su primer nivel. */
function trim(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(fields)) {
    const parts = key.split('.');
    out[parts[0] === 'items' ? parts.slice(0, 2).join('.') : parts[0]] ??= text;
  }
  return out;
}
