import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatOrderNumber,
  type CounterSaleInput,
  type CustomerDto,
  type OrderDto,
  type PaymentMethod,
  type SellableDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { debounced } from '../../core/debounced';
import { formatMoney, parseAmount } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload, type HasUnsavedChanges } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { CustomersApi } from '../customers/customers-api';
import { OrdersApi } from '../orders/orders-api';
import { PromotionOffer } from '../promotions/promotion-offer';

interface Line {
  item: SellableDto;
  quantity: number;
}

/** Cómo pagó la última venta en esta tienda: se propone en la siguiente. */
const lastMethodKey = (storeId: string) => `os:counter-payment:${storeId}`;

const key = (s: SellableDto) => `${s.productId}/${s.variantId ?? ''}`;

/**
 * Vender: venta en mostrador en una sola pantalla. Se busca por nombre o código
 * (un lector de códigos escribe el código y pulsa Enter), se cobra y queda
 * registrada como pedido pagado y entregado, con el stock descontado.
 */
@Component({
  selector: 'os-counter-page',
  imports: [MatButtonModule, MatIconModule, RouterLink, OS_UI, PromotionOffer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './counter-page.html',
  styleUrl: './counter-page.scss',
})
export class CounterPage implements HasUnsavedChanges {
  private readonly orders = inject(OrdersApi);
  private readonly customersApi = inject(CustomersApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('search');

  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly orderNumber = formatOrderNumber;
  protected readonly methods = PAYMENT_METHODS;
  protected readonly methodLabels = PAYMENT_METHOD_LABELS;

  // ---- Búsqueda ----
  protected readonly query = signal('');
  protected readonly results = signal<SellableDto[] | null>(null);
  private readonly search = debounced(
    (q) => this.orders.sellable(this.store()?.id ?? '', q),
    (rows) => this.results.set(rows),
  );

  // ---- Venta ----
  protected readonly lines = signal<Line[]>([]);
  protected readonly discount = signal('');
  protected readonly method = signal<PaymentMethod | null>(null);
  protected readonly received = signal('');
  protected readonly notes = signal('');

  // ---- Cliente (opcional) ----
  protected readonly customerOpen = signal(false);
  protected readonly customerQuery = signal('');
  protected readonly customerResults = signal<CustomerDto[]>([]);
  protected readonly customer = signal<CustomerDto | null>(null);
  protected readonly customerName = signal('');
  protected readonly customerPhone = signal('');
  private readonly searchCustomers = debounced(
    (q) => this.customersApi.list(this.store()?.id ?? '', { q, pageSize: 25 }),
    (page) => this.customerResults.set(page.items.slice(0, 5)),
  );

  protected readonly busy = signal(false);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly lastSale = signal<OrderDto | null>(null);

  protected readonly units = computed(() => this.lines().reduce((n, l) => n + l.quantity, 0));
  protected readonly subtotal = computed(() => round(this.lines().reduce((sum, l) => sum + l.item.priceBob * l.quantity, 0)));
  /** Lo vendido, para preguntar qué promociones le tocan. */
  protected readonly promoItems = computed(() =>
    this.lines().map((l) => ({ productId: l.item.productId, variantId: l.item.variantId, quantity: l.quantity })),
  );
  protected readonly discountValue = computed(() => parseAmount(this.discount()) ?? 0);
  protected readonly total = computed(() => Math.max(0, round(this.subtotal() - this.discountValue())));
  /** Vuelto del efectivo, si se escribió cuánto entregó el cliente. */
  protected readonly change = computed(() => {
    const got = parseAmount(this.received());
    return got === null ? null : round(got - this.total());
  });

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const id = this.store()?.id;
    if (id) {
      const saved = localStorage.getItem(lastMethodKey(id)) as PaymentMethod | null;
      if (saved && (PAYMENT_METHODS as readonly string[]).includes(saved)) this.method.set(saved);
    }
  }

  hasUnsavedChanges(): boolean {
    return this.lines().length > 0 && !this.busy();
  }

  // ---- Búsqueda ----

  protected onQuery(value: string): void {
    this.query.set(value);
    this.search(value.trim());
  }

  protected browse(): void {
    if (this.results() === null) this.search(this.query().trim());
  }

  /**
   * Enter en la búsqueda: si el texto es el código de un producto o hay un solo
   * resultado, lo añade y limpia la búsqueda (así funciona un lector de códigos).
   */
  protected async onSearchEnter(event: Event): Promise<void> {
    event.preventDefault();
    const q = this.query().trim();
    const storeId = this.store()?.id;
    if (!q || !storeId) return;
    const rows = await this.orders.sellable(storeId, q).catch(() => [] as SellableDto[]);
    this.results.set(rows);
    const exact = rows.find((r) => r.code.toLowerCase() === q.toLowerCase());
    const pick = exact ?? (rows.length === 1 ? rows[0] : null);
    if (pick && this.add(pick)) {
      this.query.set('');
      this.searchBox()?.nativeElement.focus();
    }
  }

  protected stockText(s: SellableDto): string {
    if (s.stock === null) return 'Bajo pedido';
    return s.stock === 0 ? 'Agotado' : `Quedan ${s.stock}`;
  }

  protected inSale(s: SellableDto): number {
    return this.lines().find((l) => key(l.item) === key(s))?.quantity ?? 0;
  }

  // ---- Venta ----

  /** Añade una unidad. Devuelve falso si no hay stock para otra. */
  protected add(s: SellableDto): boolean {
    if (s.stock === 0) return false;
    const current = this.inSale(s);
    if (s.stock !== null && current >= s.stock) {
      this.toast.info(`Solo hay ${s.stock} de ${label(s)}.`);
      return false;
    }
    this.lastSale.set(null);
    this.clearError(`items`);
    this.lines.update((lines) =>
      current ? lines.map((l) => (key(l.item) === key(s) ? { ...l, quantity: l.quantity + 1 } : l)) : [...lines, { item: s, quantity: 1 }],
    );
    return true;
  }

  protected setQuantity(index: number, value: number): void {
    const line = this.lines()[index];
    if (!line) return;
    const max = line.item.stock ?? 999;
    const quantity = Math.max(1, Math.min(max, Math.floor(value) || 1));
    this.clearError(`items.${index}`);
    this.lines.update((lines) => lines.map((l, i) => (i === index ? { ...l, quantity } : l)));
  }

  protected remove(index: number): void {
    this.lines.update((lines) => lines.filter((_, i) => i !== index));
    this.errors.set({});
  }

  protected maxFor(line: Line): number {
    return line.item.stock ?? 999;
  }

  protected label = label;

  // ---- Cliente ----

  protected onCustomerQuery(value: string): void {
    this.customerQuery.set(value);
    if (value.trim().length >= 2) this.searchCustomers(value.trim());
    else this.customerResults.set([]);
  }

  protected chooseCustomer(c: CustomerDto): void {
    this.customer.set(c);
    this.customerQuery.set('');
    this.customerResults.set([]);
    this.clearError('customerId');
  }

  protected clearCustomer(): void {
    this.customer.set(null);
    this.customerName.set('');
    this.customerPhone.set('');
    this.customerOpen.set(false);
  }

  // ---- Cobrar ----

  protected async charge(): Promise<void> {
    const store = this.store();
    if (!store || this.busy()) return;
    const errors: Record<string, string> = {};
    if (!this.lines().length) errors['items'] = 'Añade al menos un producto';
    if (!this.method()) errors['paymentMethod'] = 'Elige cómo pagó';
    if (parseAmount(this.discount()) === null && this.discount().trim()) errors['discount'] = 'Escribe un monto. Ej.: 10';
    if (Object.keys(errors).length) {
      this.errors.set(errors);
      return;
    }
    const chosen = this.customer();
    const input: CounterSaleInput = {
      items: this.lines().map((l) => ({ productId: l.item.productId, variantId: l.item.variantId, quantity: l.quantity })),
      paymentMethod: this.method() as PaymentMethod,
      discount: this.discountValue(),
      customerId: chosen?.id ?? null,
      customerName: chosen ? null : this.customerName().trim() || null,
      customerPhone: chosen ? null : this.customerPhone().trim() || null,
      notes: this.notes().trim() || null,
    };
    this.busy.set(true);
    this.message.set(null);
    try {
      const sale = await this.orders.counterSale(store.id, input);
      localStorage.setItem(lastMethodKey(store.id), input.paymentMethod);
      this.lastSale.set(sale);
      this.toast.ok(`Venta ${formatOrderNumber(sale.number)} registrada.`);
      this.reset();
      // El stock cambió: la lista de resultados se vuelve a pedir.
      this.search(this.query().trim());
      this.searchBox()?.nativeElement.focus();
    } catch (error) {
      const fields = apiFields(error);
      this.errors.set(fields);
      const known = Object.keys(fields).every((k) => /^(items(\.\d+)?|discount|paymentMethod|customer\w*)$/.test(k));
      if (!Object.keys(fields).length || !known) this.message.set(apiMessage(error, 'No se pudo registrar la venta'));
    } finally {
      this.busy.set(false);
    }
  }

  private reset(): void {
    this.lines.set([]);
    this.discount.set('');
    this.received.set('');
    this.notes.set('');
    this.errors.set({});
    this.clearCustomer();
  }

  protected clearError(field: string): void {
    if (!this.errors()[field]) return;
    this.errors.update((errors) => {
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }
}

function label(s: SellableDto): string {
  return s.variantLabel ? `${s.name} (${s.variantLabel})` : s.name;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
