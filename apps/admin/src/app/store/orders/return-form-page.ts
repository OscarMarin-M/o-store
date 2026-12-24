import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  RETURN_CONDITIONS,
  RETURN_CONDITION_LABELS,
  canReturn,
  formatOrderNumber,
  returnValueCents,
  type OrderDto,
  type OrderReturnInput,
  type PaymentMethod,
  type ReturnCondition,
  type ReturnableLineDto,
  type SellableDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload, type HasUnsavedChanges } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from './orders-api';
import { SellablePicker, sellableKey, sellableLabel } from './sellable-picker';

interface BackLine {
  line: ReturnableLineDto;
  left: number;
  checked: boolean;
  quantity: number;
  condition: ReturnCondition;
}
interface TakenLine {
  item: SellableDto;
  quantity: number;
}

/**
 * Registrar un cambio o una devolución de un pedido entregado, con preguntas y el resultado
 * a la vista: qué devuelve, qué se lleva, quién paga la diferencia y cómo queda el stock.
 */
@Component({
  selector: 'os-return-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI, SellablePicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './return-form-page.html',
  styleUrl: './return-form-page.scss',
})
export class ReturnFormPage implements HasUnsavedChanges {
  private readonly api = inject(OrdersApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly orderId = input.required<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly orderNumber = formatOrderNumber;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly methods = PAYMENT_METHODS;
  protected readonly methodLabels = PAYMENT_METHOD_LABELS;
  protected readonly conditions = RETURN_CONDITIONS;
  protected readonly conditionLabels = RETURN_CONDITION_LABELS;
  protected readonly label = sellableLabel;

  protected readonly order = signal<OrderDto | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'closed' | 'error'>('loading');
  protected readonly back = signal<BackLine[]>([]);
  protected readonly taken = signal<TakenLine[]>([]);
  protected readonly method = signal<PaymentMethod | null>(null);
  protected readonly note = signal('');
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly saving = signal(false);
  private saved = false;

  protected readonly chosen = computed(() => this.back().filter((b) => b.checked));
  protected readonly takenKeys = computed(() => this.taken().map((t) => sellableKey(t.item)));
  private readonly returnedCents = computed(() => this.chosen().reduce((sum, b) => sum + returnValueCents(b.line, b.quantity), 0));
  private readonly takenCents = computed(() => this.taken().reduce((sum, t) => sum + Math.round(t.item.priceBob * 100) * t.quantity, 0));
  protected readonly returnedTotal = computed(() => this.returnedCents() / 100);
  protected readonly takenTotal = computed(() => this.takenCents() / 100);
  /** Positivo: paga el cliente. Negativo: se le devuelve. */
  protected readonly difference = computed(() => (this.takenCents() - this.returnedCents()) / 100);

  /** Cómo queda el stock: lo dañado no vuelve y lo bajo pedido no lleva. */
  protected readonly stockMoves = computed(() => {
    const moves = new Map<string, number>();
    const add = (name: string, n: number) => moves.set(name, (moves.get(name) ?? 0) + n);
    for (const b of this.chosen()) if (b.line.stockTracked && b.condition === 'restock') add(sellableLabel(b.line), b.quantity);
    for (const t of this.taken()) if (t.item.stock !== null) add(sellableLabel(t.item), -t.quantity);
    return [...moves].filter(([, n]) => n !== 0).map(([name, n]) => ({ name, text: n > 0 ? `+${n}` : `−${-n}` }));
  });
  protected readonly damaged = computed(() => this.chosen().filter((b) => b.condition === 'damaged').reduce((n, b) => n + b.quantity, 0));

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    effect(() => {
      const store = this.store();
      const id = this.orderId();
      if (store) untracked(() => void this.load(store.id, id));
    });
  }

  hasUnsavedChanges(): boolean {
    return !this.saved && !this.saving() && (this.chosen().length > 0 || this.taken().length > 0);
  }

  protected worth(b: BackLine): string {
    return this.money(returnValueCents(b.line, b.checked ? b.quantity : 1) / 100);
  }

  protected toggle(i: number, checked: boolean): void {
    this.patch(i, { checked });
    this.clear('returned', `returned.${i}`);
  }

  protected patch(i: number, change: Partial<BackLine>): void {
    this.back.update((list) => list.map((b, n) => (n === i ? { ...b, ...change } : b)));
  }

  protected add(item: SellableDto): void {
    const at = this.takenKeys().indexOf(sellableKey(item));
    if (at >= 0) return this.setTaken(at, this.taken()[at].quantity + 1);
    this.taken.update((list) => [...list, { item, quantity: 1 }]);
  }

  protected setTaken(i: number, quantity: number): void {
    this.taken.update((list) => list.map((t, n) => (n === i ? { ...t, quantity: Math.min(quantity, this.max(t)) } : t)));
    this.clear(`taken.${i}`);
  }

  protected remove(i: number): void {
    this.taken.update((list) => list.filter((_, n) => n !== i));
    this.clear(...Object.keys(this.errors()).filter((k) => k.startsWith('taken')));
  }

  /** Lo que devuelve de esa misma talla también se puede volver a llevar. */
  protected max(t: TakenLine): number {
    if (t.item.stock === null) return 999;
    const back = this.chosen().filter((b) => b.condition === 'restock' && b.line.code === t.item.code).reduce((n, b) => n + b.quantity, 0);
    return Math.max(1, t.item.stock + back);
  }

  protected setMethod(m: PaymentMethod): void {
    this.method.set(m);
    this.clear('paymentMethod');
  }

  protected async save(): Promise<void> {
    const store = this.store();
    const order = this.order();
    if (!store || !order || this.saving()) return;
    const chosen = this.chosen();
    const difference = this.difference();
    const errors: Record<string, string> = {};
    if (!chosen.length) errors['returned'] = 'Marca qué te devuelve';
    if (difference !== 0 && !this.method()) errors['paymentMethod'] = difference > 0 ? 'Elige cómo te paga la diferencia' : 'Elige cómo le devuelves la diferencia';
    this.errors.set(errors);
    if (Object.keys(errors).length) return;
    const input: OrderReturnInput = {
      version: order.version,
      returned: chosen.map((b) => ({ lineId: b.line.lineId, quantity: b.quantity, condition: b.condition })),
      taken: this.taken().map((t) => ({ productId: t.item.productId, variantId: t.item.variantId, quantity: t.quantity })),
      paymentMethod: difference === 0 ? null : this.method(),
      note: this.note().trim() || null,
    };
    this.saving.set(true);
    try {
      await this.api.createReturn(store.id, order.id, input);
      this.saved = true;
      this.toast.ok(this.taken().length ? 'Cambio registrado.' : 'Devolución registrada.');
      await this.router.navigate(['/tienda', store.id, 'pedidos', order.id]);
    } catch (error) {
      this.showErrors(error, chosen);
    } finally {
      this.saving.set(false);
    }
  }

  /** La API cuenta solo las líneas enviadas: se pasan a su sitio en la pantalla. */
  private showErrors(error: unknown, sent: BackLine[]): void {
    const shown: Record<string, string> = {};
    const lost: string[] = [];
    for (const [field, message] of Object.entries(apiFields(error))) {
      const line = /^returned\.(\d+)/.exec(field);
      if (line) shown[`returned.${this.back().indexOf(sent[Number(line[1])])}`] = message;
      else if (/^(returned|paymentMethod|note|taken\.\d+)$/.test(field)) shown[field] = message;
      else lost.push(message);
    }
    if (!Object.keys(shown).length || lost.length) shown['form'] = lost.join('. ') || apiMessage(error, 'No se pudo registrar el cambio');
    this.errors.set(shown);
  }

  private clear(...fields: string[]): void {
    this.errors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([k]) => !fields.includes(k))));
  }

  private async load(storeId: string, orderId: string): Promise<void> {
    this.state.set('loading');
    try {
      const order = await this.api.get(storeId, orderId);
      this.order.set(order);
      if (!canReturn(order)) return this.state.set('closed');
      const { lines } = await this.api.returnOptions(storeId, orderId);
      this.back.set(
        lines
          .filter((l) => l.quantity > l.returned)
          .map((line) => ({ line, left: line.quantity - line.returned, checked: false, quantity: 1, condition: 'restock' })),
      );
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }
}
