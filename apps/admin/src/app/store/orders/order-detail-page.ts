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
import { MatMenuModule } from '@angular/material/menu';
import { RouterLink } from '@angular/router';
import {
  isCarrierDispatch,
  APPAREL_MODULE,
  DELIVERY_TYPE_LABELS,
  FINAL_STATUSES,
  ORDER_STATUS_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  RETURN_CONDITION_LABELS,
  canReturn,
  canTransition,
  differenceText,
  promotionLabel,
  formatOrderNumber,
  normalizePaymentReference,
  paymentConcept,
  whatsappLink,
  type OrderDto,
  type OrderEventDto,
  type OrderStatus,
  type PaymentMethod,
} from '@o-stores/contracts';
import { apiError, apiMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ConfirmService } from '../../core/confirm.service';
import { formatDateTime } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { onOrderNews } from '../../core/order-alerts.service';
import { uploadWithProgress, type UploadHandle } from '../../core/upload';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { ExpiryActions } from './expiry-actions';
import { OrdersApi, STATUS_TONES } from './orders-api';
import { ListMemory } from '../../core/list-memory';
import { AttentionService } from '../../core/attention.service';
import { ToastService } from '../../core/toast.service';
import { AdminTitleStrategy } from '../../core/title.strategy';
import { NOTIFY_LABELS, statusMessage } from './order-messages';
import { AssistantApi } from '../whatsapp/assistant-api';

/** Qué pasó con el aviso automático de Ota (null: la tienda no tiene a Ota). */
type OtaNotice = 'waiting' | 'sent' | 'failed' | 'unknown' | null;

/** Texto del botón que lleva a cada estado. */
const ACTION_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'Volver a pendiente de pago',
  paid: 'Marcar como pagado',
  preparing: 'Pasar a preparación',
  ready_for_pickup: 'Marcar listo para recoger',
  shipped: 'Marcar como enviado',
  delivered: 'Marcar como entregado',
  cancelled: 'Cancelar pedido',
};

const ACTION_ICONS: Record<OrderStatus, string> = {
  pending_payment: 'undo',
  paid: 'payments',
  preparing: 'inventory',
  ready_for_pickup: 'storefront',
  shipped: 'local_shipping',
  delivered: 'task_alt',
  cancelled: 'cancel',
};

/** Cambios que piden un dato o una confirmación antes de hacerse. */
type PanelAction = 'paid' | 'shipped' | 'delivered' | 'cancelled' | 'shipment';

/** Foto de la guía elegida en el panel; se sube al momento y se aplica al confirmar. */
interface ShipmentPhoto {
  state: 'uploading' | 'done' | 'error';
  progress: number;
  previewUrl: string;
  path: string | null;
}

const PHOTO_TYPES: Record<string, 'png' | 'jpg' | 'webp'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
/** Pagos que se comprueban en la cuenta del banco antes de confirmarlos. */
const BANK_METHODS: readonly PaymentMethod[] = ['qr', 'transfer'];

@Component({
  selector: 'os-order-detail-page',
  imports: [ExpiryActions, MatButtonModule, MatMenuModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-detail-page.html',
  styleUrl: './order-detail-page.scss',
})
export class OrderDetailPage {
  /** Factura oculta hasta conectar la del SIN. */
  protected readonly invoicing = INVOICING_ENABLED;
  private readonly api = inject(OrdersApi);
  private readonly pageTitle = inject(AdminTitleStrategy);
  private readonly toast = inject(ToastService);
  private readonly attention = inject(AttentionService);
  protected readonly lists = inject(ListMemory);
  private readonly stores = inject(StoresService);
  private readonly confirm = inject(ConfirmService);
  private readonly auth = inject(AuthService);
  private readonly assistant = inject(AssistantApi);

  readonly orderId = input.required<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly statusLabels = ORDER_STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly deliveryLabels = DELIVERY_TYPE_LABELS;
  protected readonly paymentLabels = PAYMENT_METHOD_LABELS;
  protected readonly paymentMethods = PAYMENT_METHODS;
  protected readonly actionLabels = ACTION_LABELS;
  protected readonly actionIcons = ACTION_ICONS;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly when = formatDateTime;
  protected readonly orderNumber = formatOrderNumber;
  /** front → Frente (zonas de estampado del módulo de ropa). */
  protected readonly areaLabel = (area: string) => {
    const field = APPAREL_MODULE.fields.find((f) => f.key === 'printAreas');
    return (field && 'options' in field ? field.options.find((o) => o.value === area)?.label : null) ?? area;
  };

  protected readonly order = signal<OrderDto | null>(null);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly busy = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string; reload?: boolean } | null>(null);

  // Panel de un cambio que pide datos (pago, entrega, cancelación).
  protected readonly panel = signal<PanelAction | null>(null);
  protected readonly paymentMethod = signal<PaymentMethod | null>(null);
  protected readonly panelNote = signal('');
  protected readonly panelError = signal('');
  protected readonly shipmentReference = signal('');
  protected readonly shipmentNote = signal('');
  protected readonly shipmentPhoto = signal<ShipmentPhoto | null>(null);
  protected readonly shipmentPhotoError = signal<string | null>(null);
  /** Al editar la guía: conservar la foto que ya tiene el pedido. */
  protected readonly keepPhoto = signal(true);
  private photoUpload: UploadHandle | null = null;
  /** Al confirmar el pago: n.º de transacción visto en el banco y la casilla de que se vio. */
  protected readonly paymentReference = signal('');
  protected readonly sawPayment = signal(false);
  protected readonly concept = paymentConcept;
  protected readonly needsBankCheck = computed(() => {
    const m = this.paymentMethod();
    return m !== null && BANK_METHODS.includes(m);
  });
  /** Tras un cambio de estado: avisar al cliente por WhatsApp con el mensaje de ese paso. */
  protected readonly notify = signal<{ status: OrderStatus; version: number; link: string; ota: OtaNotice; error?: string } | null>(null);
  protected readonly notifyLabels = NOTIFY_LABELS;

  protected readonly note = signal('');
  protected readonly savingNote = signal(false);

  /** La ficha de cliente es de la sección Clientes (dueño o super_admin). */
  protected readonly canSeeCustomers = computed(() => {
    const store = this.store();
    const role = store ? this.auth.roleIn(store.id) : null;
    return role === 'store_owner' || role === 'super_admin';
  });

  protected readonly isFinal = computed(() => {
    const o = this.order();
    return !!o && FINAL_STATUSES.includes(o.status);
  });

  /** Pasos del recorrido según la entrega; el cancelado no tiene paso propio. */
  protected readonly steps = computed(() => {
    const o = this.order();
    if (!o) return [];
    // Encomienda: el recorrido termina al despacharla (salvo que ya se marcara entregada).
    const carrier = !!o.deliveryCarrier && o.status !== 'delivered';
    const flow: OrderStatus[] = [
      'pending_payment',
      'paid',
      'preparing',
      o.deliveryType === 'pickup' ? 'ready_for_pickup' : 'shipped',
      ...(carrier ? [] : (['delivered'] as OrderStatus[])),
    ];
    const current = flow.indexOf(o.status);
    return flow.map((status, i) => ({
      status,
      label: carrier && status === 'shipped' ? 'Despachado por encomienda' : ORDER_STATUS_LABELS[status],
      state: o.status === 'cancelled' ? 'muted' : i < current ? 'done' : i === current ? 'current' : 'next',
    }));
  });

  /** El siguiente paso habitual: el botón principal. */
  protected readonly carrierDone = computed(() => { const o = this.order(); return !!o && isCarrierDispatch(o); });

  protected readonly primary = computed<OrderStatus | null>(() => {
    const o = this.order();
    if (!o) return null;
    const handOver: OrderStatus = o.deliveryType === 'pickup' ? 'ready_for_pickup' : 'shipped';
    // Con productos bajo pedido (se estampan al comprar), tras el pago toca prepararlos.
    const madeToOrder = o.items.some((i) => !i.stockTracked);
    switch (o.status) {
      case 'pending_payment':
        return 'paid';
      case 'paid':
        return madeToOrder ? 'preparing' : handOver;
      case 'preparing':
        return handOver;
      case 'ready_for_pickup':
        return 'delivered';
      case 'shipped':
        // Encomienda: nuestra parte terminó; «entregado» queda en «Más cambios».
        return isCarrierDispatch(o) ? null : 'delivered';
      default:
        return null;
    }
  });

  /** El cliente ya lo tiene: se puede registrar un cambio o una devolución. */
  protected readonly returnable = computed(() => {
    const o = this.order();
    return !!o && canReturn(o);
  });
  protected readonly conditionLabels = RETURN_CONDITION_LABELS;
  protected readonly promotionLabel = promotionLabel;
  protected readonly difference = (n: number) => differenceText(n, this.money);

  /** Los demás cambios posibles, con cancelar al final. */
  protected readonly secondary = computed<OrderStatus[]>(() => {
    const o = this.order();
    if (!o) return [];
    const order: OrderStatus[] = ['preparing', 'ready_for_pickup', 'shipped', 'delivered', 'paid', 'pending_payment', 'cancelled'];
    return order.filter((s) => s !== this.primary() && canTransition(o, s));
  });

  /** La tienda tiene Ota (opción premium): los avisos de estado salen solos. */
  protected readonly hasOta = computed(() => Boolean(this.stores.active()?.features.includes('assistant')));
  protected readonly whatsapp = computed(() => {
    const o = this.order();
    const store = this.store();
    if (!o || !store) return null;
    return whatsappLink(o.customerPhone, `Hola ${o.customerName}, te escribimos de ${store.name} por tu pedido ${formatOrderNumber(o.number)}.`);
  });

  /** Pregunta a Ota unas veces si avisó de esta versión del pedido (el aviso sale en segundo plano). */
  private async followNotice(storeId: string, orderId: string, version: number): Promise<void> {
    const update = (ota: OtaNotice, error?: string) =>
      this.notify.update((n) => (n && n.version === version ? { ...n, ota, error } : n));
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (this.notify()?.version !== version) return;
      try {
        const notice = await this.assistant.orderNotice(storeId, orderId, version);
        if (!notice) continue;
        return notice.status === 'failed' ? update('failed', notice.error ?? undefined) : update('sent');
      } catch {
        return update('unknown');
      }
    }
    update('unknown');
  }

  constructor() {
    // La pestaña lleva el número del pedido.
    effect(() => {
      const o = this.order();
      if (o) untracked(() => this.pageTitle.setPage(`Pedido ${formatOrderNumber(o.number)}`));
    });
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const orderId = this.orderId();
      if (id) untracked(() => void this.load(id, orderId));
    });
    // Puede ser el comprobante de este pedido. A mitad de un cambio no se toca nada.
    onOrderNews(() => {
      const id = storeId();
      if (id && !this.panel() && !this.busy()) void this.load(id, this.orderId(), true);
    });
  }

  // ---- Cambios de estado ----

  protected async act(to: OrderStatus): Promise<void> {
    this.message.set(null);
    this.notify.set(null);
    if (to === 'paid' || to === 'shipped' || to === 'delivered' || to === 'cancelled') {
      this.openPanel(to);
      // Si el cliente subió comprobante, casi seguro pagó con QR.
      this.paymentMethod.set(to === 'paid' && this.order()?.paymentProof ? 'qr' : null);
      return;
    }
    if (
      to === 'pending_payment' &&
      !(await this.confirm.ask({
        title: '¿Volver a pendiente de pago?',
        message: 'Se borra el método y la fecha de pago. Úsalo si lo marcaste como pagado por error.',
        confirmLabel: 'Volver a pendiente',
      }))
    ) {
      return;
    }
    await this.change(to, {});
  }

  /** Corregir la guía de un pedido ya enviado (número, foto, mensaje). */
  protected editShipment(): void {
    this.message.set(null);
    this.notify.set(null);
    this.openPanel('shipment');
  }

  private openPanel(action: PanelAction): void {
    const o = this.order();
    this.panel.set(action);
    this.shipmentReference.set(o?.shipmentReference ?? '');
    this.shipmentNote.set(o?.shipmentNote ?? '');
    this.paymentReference.set(o?.paymentReference ?? '');
    this.sawPayment.set(false);
    this.keepPhoto.set(true);
    this.discardPhoto();
    this.panelNote.set('');
    this.panelError.set('');
  }

  protected closePanel(): void {
    this.discardPhoto();
    this.panel.set(null);
  }

  protected panelLabel(action: PanelAction): string {
    return action === 'shipment' ? 'Editar guía de envío' : ACTION_LABELS[action];
  }

  protected panelIcon(action: PanelAction): string {
    return action === 'shipment' ? 'check' : ACTION_ICONS[action];
  }

  protected async confirmPanel(): Promise<void> {
    const to = this.panel();
    if (!to) return;
    if (to === 'paid' && !this.paymentMethod()) {
      this.panelError.set('Elige cómo pagó');
      return;
    }
    const reference = normalizePaymentReference(this.paymentReference());
    if (to === 'paid' && this.needsBankCheck()) {
      if (reference && reference.length < 4) {
        this.panelError.set('El n.º de transacción es muy corto. Cópialo tal como sale en tu banco');
        return;
      }
      if (!this.sawPayment()) {
        this.panelError.set('Marca que viste el pago en tu cuenta del banco');
        return;
      }
    }
    if (this.shipmentPhoto()?.state === 'uploading') {
      this.panelError.set('Espera a que termine de subir la foto de la guía');
      return;
    }
    const photoPath = this.photoPathToSend();
    if (to === 'shipment') {
      if (await this.saveShipment(photoPath)) this.closePanel();
      return;
    }
    const ok = await this.change(to, {
      paymentMethod: to === 'paid' ? (this.paymentMethod() ?? undefined) : undefined,
      paymentReference: to === 'paid' && this.needsBankCheck() && reference ? reference : undefined,
      shipmentReference: to === 'shipped' ? this.shipmentReference().trim() || null : undefined,
      shipmentPhotoPath: to === 'shipped' ? photoPath : undefined,
      shipmentNote: to === 'shipped' ? this.shipmentNote().trim() || null : undefined,
      note: this.panelNote().trim() || null,
    });
    if (ok) this.closePanel();
  }

  /** Foto nueva subida, null si se quitó la que había, undefined para no tocarla. */
  private photoPathToSend(): string | null | undefined {
    const photo = this.shipmentPhoto();
    if (photo?.state === 'done' && photo.path) return photo.path;
    if (this.panel() === 'shipment' && !this.keepPhoto() && this.order()?.shipmentPhotoUrl) return null;
    return undefined;
  }

  private async saveShipment(photoPath: string | null | undefined): Promise<boolean> {
    const store = this.store();
    const o = this.order();
    if (!store || !o || this.busy()) return false;
    this.busy.set(true);
    try {
      const saved = await this.api.updateShipment(store.id, o.id, {
        version: o.version,
        shipmentReference: this.shipmentReference().trim() || null,
        ...(photoPath !== undefined ? { shipmentPhotoPath: photoPath } : {}),
        shipmentNote: this.shipmentNote().trim() || null,
      });
      this.order.set(saved);
      this.message.set(null);
      this.toast.ok('Guía de envío guardada.');
      return true;
    } catch (error) {
      this.showError(error, 'No se pudo guardar la guía.');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  // ---- Foto de la guía ----

  protected pickPhoto(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.takePhoto(file);
  }

  protected dropPhoto(event: DragEvent): void {
    event.preventDefault();
    const file = Array.from(event.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/'));
    if (file) void this.takePhoto(file);
  }

  private async takePhoto(file: File): Promise<void> {
    const store = this.store();
    const o = this.order();
    const ext = PHOTO_TYPES[file.type];
    if (!store || !o) return;
    if (!ext) {
      this.shipmentPhotoError.set(`${file.name}: sube la foto como PNG, JPG o WebP`);
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      this.shipmentPhotoError.set(`${file.name}: pesa ${(file.size / 1048576).toFixed(1)} MB y el máximo es 8 MB. Una foto del celular suele pesar menos`);
      return;
    }
    this.shipmentPhotoError.set(null);
    this.discardPhoto();
    const previewUrl = URL.createObjectURL(file);
    this.shipmentPhoto.set({ state: 'uploading', progress: 0, previewUrl, path: null });
    try {
      const target = await this.api.shipmentUpload(store.id, o.id, ext);
      this.photoUpload = uploadWithProgress(target.signedUrl, file, (progress) =>
        this.shipmentPhoto.update((p) => (p?.previewUrl === previewUrl ? { ...p, progress } : p)),
      );
      await this.photoUpload.done;
      this.shipmentPhoto.update((p) => (p?.previewUrl === previewUrl ? { ...p, state: 'done', progress: 1, path: target.path } : p));
    } catch {
      this.shipmentPhoto.update((p) => (p?.previewUrl === previewUrl ? { ...p, state: 'error' } : p));
    } finally {
      this.photoUpload = null;
    }
  }

  protected discardPhoto(): void {
    this.photoUpload?.abort();
    this.photoUpload = null;
    const photo = this.shipmentPhoto();
    if (photo) URL.revokeObjectURL(photo.previewUrl);
    this.shipmentPhoto.set(null);
    this.shipmentPhotoError.set(null);
  }

  private async change(
    to: OrderStatus,
    extra: {
      paymentMethod?: PaymentMethod;
      paymentReference?: string;
      shipmentReference?: string | null;
      shipmentPhotoPath?: string | null;
      shipmentNote?: string | null;
      note?: string | null;
    },
  ): Promise<boolean> {
    const store = this.store();
    const o = this.order();
    if (!store || !o || this.busy()) return false;
    this.busy.set(true);
    try {
      const saved = await this.api.setStatus(store.id, o.id, {
        status: to,
        version: o.version,
        note: extra.note ?? null,
        ...(extra.paymentMethod ? { paymentMethod: extra.paymentMethod } : {}),
        ...(extra.paymentReference ? { paymentReference: extra.paymentReference } : {}),
        ...(extra.shipmentPhotoPath !== undefined ? { shipmentPhotoPath: extra.shipmentPhotoPath } : {}),
        shipmentNote: extra.shipmentNote ?? null,
        // Solo cuenta al pasar a enviado; la API lo ignora en los demás pasos.
        shipmentReference: extra.shipmentReference ?? null,
      });
      this.order.set(saved);
      // El cliente no se entera solo: se ofrece avisarle con el mensaje de este paso.
      const text = statusMessage(saved, store.name);
      const link = text ? whatsappLink(saved.customerPhone, text) : null;
      // Con Ota, la API ya le avisó por WhatsApp: se comprueba y el enlace queda de respaldo.
      const withOta = Boolean(store.features.includes('assistant') && saved.customerPhone);
      this.notify.set(link ? { status: saved.status, version: saved.version, link, ota: withOta ? 'waiting' : null } : null);
      if (link && withOta) void this.followNotice(store.id, saved.id, saved.version);
      this.message.set(null);
      this.toast.ok(`Pedido ${ORDER_STATUS_LABELS[saved.status].toLowerCase()}.`);
      void this.attention.refresh(store.id, true);
      return true;
    } catch (error) {
      this.showError(error, 'No se pudo cambiar el estado.');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  // ---- Notas ----

  protected async addNote(): Promise<void> {
    const store = this.store();
    const o = this.order();
    const text = this.note().trim();
    if (!store || !o || !text || this.savingNote()) return;
    this.savingNote.set(true);
    try {
      this.order.set(await this.api.addNote(store.id, o.id, text));
      this.note.set('');
    } catch (error) {
      this.showError(error, 'No se pudo guardar la nota.');
    } finally {
      this.savingNote.set(false);
    }
  }

  // ---- Historial ----

  protected eventTitle(e: OrderEventDto): string {
    switch (e.type) {
      case 'created':
        return 'Pedido registrado';
      case 'status':
        return e.toStatus ? `Pasó a ${ORDER_STATUS_LABELS[e.toStatus].toLowerCase()}` : 'Cambio de estado';
      case 'updated':
        return e.message ?? 'Pedido editado';
      case 'return':
        return 'Cambio o devolución';
      default:
        return 'Nota';
    }
  }

  /** El mensaje se muestra aparte salvo en "editado", donde ya es el título. */
  protected eventMessage(e: OrderEventDto): string | null {
    return e.type === 'updated' || e.type === 'created' ? null : e.message;
  }

  // ---- Interno ----

  /** `quiet`: se actualiza sola; si falla o se empezó un cambio, se queda como estaba. */
  protected async load(storeId: string, orderId: string, quiet = false): Promise<void> {
    if (!quiet) this.loadState.set(this.order()?.id === orderId ? 'ready' : 'loading');
    try {
      const order = await this.api.get(storeId, orderId);
      if (quiet && (this.panel() || this.busy() || this.orderId() !== orderId)) return;
      this.order.set(order);
      this.loadState.set('ready');
    } catch {
      if (!quiet) this.loadState.set('error');
    }
  }

  protected async reload(): Promise<void> {
    const store = this.store();
    if (!store) return;
    this.message.set(null);
    this.closePanel();
    await this.load(store.id, this.orderId());
  }

  private showError(error: unknown, fallback: string): void {
    // Otra persona lo cambió antes: lo útil es recargar, no reintentar.
    const conflict = apiError(error)?.statusCode === 409 && !!apiError(error)?.message.startsWith('Otra persona');
    this.message.set({ kind: 'error', text: apiMessage(error, fallback), reload: conflict });
  }
}
