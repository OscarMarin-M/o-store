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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  BOLIVIA_DEPARTMENTS,
  deliveryCost,
  formatOrderNumber,
  issuesToFields,
  missingAddressText,
  orderInputSchema,
  orderUpdateSchema,
  type CustomerDto,
  type DeliveryMethodDto,
  type DeliveryType,
  type OrderDto,
  type PaymentMethod,
  type SellableDto,
} from '@o-stores/contracts';
import { apiError, apiFields, apiMessage } from '../../core/api-error';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { debounced } from '../../core/debounced';
import { OS_UI } from '../../ui/ui';
import { CustomersApi } from '../customers/customers-api';
import { DeliveryApi, priceSummary } from '../delivery/delivery-api';
import { PromotionOffer } from '../promotions/promotion-offer';
import { OrdersApi } from './orders-api';
import { ListMemory } from '../../core/list-memory';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';

/** Una línea del pedido en el formulario. */
interface Line {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  code: string;
  /** Precio unitario en BOB. */
  unitPrice: number;
  /** Lo disponible al añadirla; null = bajo pedido o desconocido (al editar). */
  stock: number | null;
  coverUrl: string | null;
  quantity: string;
  notes: string;
}

const lineKey = (productId: string, variantId: string | null) => `${productId}/${variantId ?? ''}`;

/** Campos con hueco propio en el formulario; lo demás va al aviso general. */
const SHOWN = [
  'customerName',
  'customerPhone',
  'customerEmail',
  'billingDocument',
  'billingName',
  'deliveryMethodId',
  'deliveryZoneId',
  'deliveryCity',
  'deliveryCarrier',
  'deliveryAddress',
  'deliveryCost',
  'discount',
  'customerNote',
  'notes',
  'items',
  'paymentMethod',
];

@Component({
  selector: 'os-order-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI, PromotionOffer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-form-page.html',
  styleUrl: './order-form-page.scss',
})
export class OrderFormPage {
  /** Factura oculta hasta conectar la del SIN. */
  protected readonly invoicing = INVOICING_ENABLED;
  private readonly api = inject(OrdersApi);
  private readonly toast = inject(ToastService);
  protected readonly lists = inject(ListMemory);
  private readonly customersApi = inject(CustomersApi);
  private readonly deliveryApi = inject(DeliveryApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly stores = inject(StoresService);

  /** Viene de la URL al editar; vacío al registrar uno nuevo. */
  readonly orderId = input<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly paymentMethods = PAYMENT_METHODS;
  protected readonly paymentLabels = PAYMENT_METHOD_LABELS;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly orderNumber = formatOrderNumber;

  protected readonly isNew = computed(() => !this.orderId());
  protected readonly order = signal<OrderDto | null>(null);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('ready');

  // Cliente
  protected readonly customerId = signal<string | null>(null);
  protected readonly customerName = signal('');
  protected readonly customerPhone = signal('');
  protected readonly customerEmail = signal('');
  protected readonly customerQuery = signal('');
  protected readonly customerResults = signal<CustomerDto[]>([]);

  // Productos
  protected readonly lines = signal<Line[]>([]);
  protected readonly productQuery = signal('');
  protected readonly productResults = signal<SellableDto[] | null>(null);

  // Entrega, pago, factura y notas
  /** Formas de entrega de la tienda; sin ninguna, se elige recojo o envío a mano. */
  protected readonly methods = signal<DeliveryMethodDto[]>([]);
  protected readonly methodId = signal<string | null>(null);
  protected readonly zoneId = signal<string | null>(null);
  protected readonly method = computed(() => this.methods().find((m) => m.id === this.methodId()) ?? null);
  protected readonly methodSummary = (m: DeliveryMethodDto) => priceSummary(m, this.money);
  protected readonly deliveryType = signal<DeliveryType>('pickup');
  protected readonly deliveryCity = signal('');
  protected readonly deliveryCarrier = signal('');
  protected readonly departments = BOLIVIA_DEPARTMENTS;
  protected readonly deliveryAddress = signal('');
  protected readonly deliveryCost = signal('');
  protected readonly discount = signal('');
  protected readonly alreadyPaid = signal(false);
  protected readonly paymentMethod = signal<PaymentMethod | null>(null);
  protected readonly billingDocument = signal('');
  protected readonly billingName = signal('');
  protected readonly customerNote = signal('');
  protected readonly notes = signal('');

  protected readonly errors = signal<Record<string, string>>({});
  protected readonly saving = signal(false);
  protected readonly message = signal<{ text: string; reload?: boolean } | null>(null);

  /** Al editar, los productos solo cambian mientras espera el pago. */
  protected readonly itemsEditable = computed(() => this.isNew() || this.order()?.status === 'pending_payment');

  protected readonly subtotal = computed(() =>
    this.lines().reduce((sum, l) => sum + Math.round(l.unitPrice * 100) * (this.quantity(l) || 0), 0) / 100,
  );
  /** Lo pedido, para preguntar qué promociones le tocan. */
  protected readonly promoItems = computed(() =>
    this.lines().flatMap((l) => (this.quantity(l) > 0 ? [{ productId: l.productId, variantId: l.variantId, quantity: this.quantity(l) }] : [])),
  );
  protected readonly discountAmount = computed(() => this.amount(this.discount()) || 0);
  /** Costo según la forma y la zona (y el envío gratis); null si falta la zona. */
  protected readonly suggestedCost = computed(() => {
    const m = this.method();
    return m ? deliveryCost(m, this.zoneId(), this.subtotal()) : null;
  });
  /** Lo escrito; vacío = el sugerido por la forma de entrega. */
  protected readonly deliveryAmount = computed(() => {
    if (this.deliveryType() !== 'delivery') return 0;
    return this.deliveryCost().trim() ? this.amount(this.deliveryCost()) || 0 : (this.suggestedCost() ?? 0);
  });
  protected readonly total = computed(
    () => Math.round((this.subtotal() - this.discountAmount() + this.deliveryAmount()) * 100) / 100,
  );

  private readonly searchCustomers = debounced(
    (q) => this.customersApi.list(this.store()?.id ?? '', { q, pageSize: 25 }),
    (page) => this.customerResults.set(page.items.slice(0, 6)),
  );
  private readonly searchProducts = debounced(
    (q) => this.api.sellable(this.store()?.id ?? '', q),
    (rows) => this.productResults.set(rows),
  );

  /** Cambios sin guardar: se pregunta antes de salir. */
  private readonly unsaved = trackUnsaved(
    () => this.loadState() === 'ready',
    () => this.draft(),
    () => this.saving(),
  );

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const orderId = this.orderId();
      if (id) untracked(() => void this.load(id, orderId));
    });
  }

  // ---- Cliente ----

  protected onCustomerQuery(q: string): void {
    this.customerQuery.set(q);
    if (q.trim().length < 2) {
      this.customerResults.set([]);
      return;
    }
    this.searchCustomers(q.trim());
  }

  protected pickCustomer(c: CustomerDto): void {
    this.customerId.set(c.id);
    this.customerName.set(c.name);
    this.customerPhone.set(c.phone ?? '');
    this.customerEmail.set(c.email ?? '');
    // La factura se propone con sus datos, si los tiene y aún no se escribió otra.
    if (!this.billingDocument()) this.billingDocument.set(c.documentNumber ?? '');
    if (!this.billingName()) this.billingName.set(c.businessName ?? '');
    this.customerQuery.set('');
    this.customerResults.set([]);
    this.clearError('customerName');
  }

  /** Deja de usar el cliente elegido: los datos se quedan para editarlos. */
  protected unlinkCustomer(): void {
    this.customerId.set(null);
  }

  // ---- Productos ----

  protected onProductQuery(q: string): void {
    this.productQuery.set(q);
    this.searchProducts(q.trim());
  }

  protected browseProducts(): void {
    if (this.productResults() === null) this.searchProducts(this.productQuery().trim());
  }

  protected inOrder(s: SellableDto): boolean {
    return this.lines().some((l) => l.key === lineKey(s.productId, s.variantId));
  }

  protected addLine(s: SellableDto): void {
    const key = lineKey(s.productId, s.variantId);
    const existing = this.lines().find((l) => l.key === key);
    if (existing) {
      this.setLine(key, { quantity: String((this.quantity(existing) || 0) + 1) });
    } else {
      this.lines.update((lines) => [
        ...lines,
        {
          key,
          productId: s.productId,
          variantId: s.variantId,
          name: s.name,
          variantLabel: s.variantLabel,
          code: s.code,
          unitPrice: s.priceBob,
          stock: s.stock,
          coverUrl: s.coverUrl,
          quantity: '1',
          notes: '',
        },
      ]);
    }
    this.clearError('items');
  }

  protected removeLine(key: string): void {
    this.lines.update((lines) => lines.filter((l) => l.key !== key));
  }

  protected setLine(key: string, changes: Partial<Line>): void {
    this.lines.update((lines) => lines.map((l) => (l.key === key ? { ...l, ...changes } : l)));
    this.clearError(`items.${this.lines().findIndex((l) => l.key === key)}`);
  }

  protected quantity(line: Line): number {
    const n = Number(line.quantity);
    return Number.isInteger(n) ? n : NaN;
  }

  protected lineError(index: number): string | null {
    return this.errors()[`items.${index}`] ?? null;
  }

  protected stockText(s: SellableDto): string {
    if (s.stock === null) return 'Bajo pedido';
    return s.stock === 0 ? 'Agotado' : `Quedan ${s.stock}`;
  }

  // ---- Entrega ----

  protected pickMethod(m: DeliveryMethodDto): void {
    this.methodId.set(m.id);
    this.deliveryType.set(m.type);
    this.zoneId.set(m.zones.length === 1 ? m.zones[0].id : null);
    this.deliveryCost.set('');
    this.clearError('deliveryMethodId');
  }

  /** Lo que se guardaría: datos del pedido y sus productos. */
  private draft() {
    const base = {
      customerId: this.customerId(),
      customerName: this.customerName(),
      customerPhone: this.customerPhone(),
      customerEmail: this.customerEmail(),
      billingDocument: this.billingDocument(),
      billingName: this.billingName(),
      deliveryType: this.deliveryType(),
      deliveryMethodId: this.methodId(),
      deliveryZoneId: this.method()?.zones.length ? this.zoneId() : null,
      deliveryCity: this.deliveryType() === 'delivery' ? this.deliveryCity() : '',
      deliveryCarrier: this.method()?.asksCarrier ? this.deliveryCarrier() : '',
      deliveryAddress: this.deliveryType() === 'delivery' ? this.deliveryAddress() : '',
      deliveryCost: this.deliveryAmount(),
      discount: this.amount(this.discount()),
      customerNote: this.customerNote(),
      notes: this.notes(),
    };
    const items = this.lines().map((l) => ({
      productId: l.productId,
      variantId: l.variantId,
      quantity: this.quantity(l),
      notes: l.notes,
    }));
    return { base, items };
  }

  // ---- Guardar ----

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    this.message.set(null);

    const { base, items } = this.draft();

    const order = this.order();
    const parsed = order
      ? orderUpdateSchema.safeParse({ ...base, version: order.version, ...(this.itemsEditable() ? { items } : {}) })
      : orderInputSchema.safeParse({ ...base, items, paymentMethod: this.alreadyPaid() ? this.paymentMethod() : null });
    const method = this.method();
    const noAddress = method?.type === 'delivery' && !base.deliveryAddress.trim();
    if (!parsed.success || noAddress) {
      this.showErrors({
        ...(parsed.success ? {} : issuesToFields(parsed.error.issues)),
        ...(noAddress ? { deliveryAddress: missingAddressText(method.asksCarrier) } : {}),
      });
      return;
    }
    if (this.methods().length && !this.methodId()) {
      this.showErrors({ deliveryMethodId: 'Elige cómo lo recibe' });
      return;
    }
    if (this.method()?.zones.length && !this.zoneId()) {
      this.showErrors({ deliveryZoneId: 'Elige la zona' });
      return;
    }
    if (!order && this.alreadyPaid() && !this.paymentMethod()) {
      this.showErrors({ paymentMethod: 'Elige cómo pagó' });
      return;
    }

    this.errors.set({});
    this.saving.set(true);
    try {
      const saved = order
        ? await this.api.update(store.id, order.id, parsed.data as Parameters<OrdersApi['update']>[2])
        : await this.api.create(store.id, parsed.data as Parameters<OrdersApi['create']>[1]);
      this.toast.ok(order ? 'Cambios del pedido guardados.' : `Pedido ${formatOrderNumber(saved.number)} registrado.`);
      await this.router.navigate(['/tienda', store.id, 'pedidos', saved.id]);
    } catch (error) {
      const fields = apiFields(error);
      if (Object.keys(fields).length) {
        this.showErrors(fields);
      } else {
        const conflict = apiError(error)?.statusCode === 409;
        this.message.set({ text: apiMessage(error, 'No se pudo guardar el pedido. Inténtalo de nuevo.'), reload: conflict });
      }
    } finally {
      this.saving.set(false);
    }
  }

  protected async reload(): Promise<void> {
    const store = this.store();
    if (store) await this.load(store.id, this.orderId());
  }

  // ---- Interno ----

  /** Errores junto a su campo; las líneas por índice (items.2.quantity → items.2). */
  private showErrors(fields: Record<string, string>): void {
    const shown: Record<string, string> = {};
    let loose: string | null = null;
    for (const [key, text] of Object.entries(fields)) {
      const parts = key.split('.');
      const k = parts[0] === 'items' && parts.length > 1 ? `items.${parts[1]}` : parts[0];
      if (SHOWN.includes(parts[0])) shown[k] ??= text;
      else loose ??= text;
    }
    this.errors.set(shown);
    this.message.set({ text: loose ? `${loose}.` : 'Revisa los datos marcados.' });
  }

  protected clearError(key: string): void {
    if (this.errors()[key]) {
      this.errors.update((all) => {
        const rest = { ...all };
        delete rest[key];
        return rest;
      });
    }
  }

  private amount(value: string): number {
    const text = value.trim();
    return text === '' ? 0 : Number(text.replace(',', '.'));
  }

  private async load(storeId: string, orderId: string | undefined): Promise<void> {
    this.message.set(null);
    this.errors.set({});
    this.productResults.set(null);
    const methods = this.deliveryApi.list(storeId).catch(() => [] as DeliveryMethodDto[]);
    if (!orderId) {
      const list = (await methods).filter((m) => m.active);
      this.methods.set(list);
      if (list.length === 1) this.pickMethod(list[0]);
      this.order.set(null);
      this.loadState.set('ready');
      // Desde la ficha de un cliente: ya viene elegido.
      const customerId = this.route.snapshot.queryParamMap.get('cliente');
      if (customerId) {
        this.customersApi.get(storeId, customerId).then((c) => this.pickCustomer(c), () => undefined);
      }
      return;
    }
    this.loadState.set('loading');
    try {
      const [order, list] = await Promise.all([this.api.get(storeId, orderId), methods]);
      // Las activas y, aunque ya no lo esté, la que usa el pedido.
      this.methods.set(list.filter((m) => m.active || m.id === order.deliveryMethodId));
      this.fill(order);
      this.loadState.set('ready');
    } catch {
      this.loadState.set('error');
    }
  }

  private fill(o: OrderDto): void {
    this.order.set(o);
    this.customerId.set(o.customerId);
    this.customerName.set(o.customerName);
    this.customerPhone.set(o.customerPhone ?? '');
    this.customerEmail.set(o.customerEmail ?? '');
    this.billingDocument.set(o.billingDocument ?? '');
    this.billingName.set(o.billingName ?? '');
    this.deliveryType.set(o.deliveryType);
    this.methodId.set(o.deliveryMethodId);
    this.zoneId.set(this.method()?.zones.find((z) => z.name === o.deliveryZoneName)?.id ?? null);
    this.deliveryCity.set(o.deliveryCity ?? '');
    this.deliveryCarrier.set(o.deliveryCarrier ?? '');
    this.deliveryAddress.set(o.deliveryAddress ?? '');
    this.deliveryCost.set(o.deliveryCost ? String(o.deliveryCost) : '');
    this.discount.set(o.discount ? String(o.discount) : '');
    this.customerNote.set(o.customerNote ?? '');
    this.notes.set(o.notes ?? '');
    this.lines.set(
      o.items
        .filter((i) => i.productId)
        .map((i) => ({
          key: lineKey(i.productId as string, i.variantId),
          productId: i.productId as string,
          variantId: i.variantId,
          name: i.name,
          variantLabel: i.variantLabel,
          code: i.code,
          unitPrice: i.unitPrice,
          stock: null,
          coverUrl: i.coverUrl,
          quantity: String(i.quantity),
          notes: i.notes ?? '',
        })),
    );
  }
}
