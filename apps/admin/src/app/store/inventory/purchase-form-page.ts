import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  PURCHASE_COST_SUGGESTIONS,
  formatPurchaseNumber,
  purchaseCosts,
  type PurchaseInput,
  type SellableDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { debounced } from '../../core/debounced';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from '../orders/orders-api';
import { BlankPricesApi } from './blank-prices-api';
import { PurchasesApi } from './purchases-api';

interface Line {
  item: SellableDto;
  quantity: string;
  baseCost: string;
  /** De dónde salió el costo de compra propuesto (se borra al escribirlo a mano). */
  costFrom: 'table' | 'sibling' | null;
}

interface Cost {
  concept: string;
  amount: string;
  perUnit: boolean;
}

/** «12,50» o «12.50» → 12.5; vacío → 0; inválido → null. */
function amount(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return 0;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());

/** Inventario › Compras › Registrar compra: un lote de productos terminados con su costo. */
@Component({
  selector: 'os-purchase-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './purchase-form-page.html',
  styleUrl: './purchase-form-page.scss',
})
export class PurchaseFormPage {
  private readonly api = inject(PurchasesApi);
  private readonly orders = inject(OrdersApi);
  private readonly blankPrices = inject(BlankPricesApi);
  private readonly stores = inject(StoresService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly hasApparel = computed(() => this.store()?.modules.includes('apparel') ?? false);
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly suggestions = PURCHASE_COST_SUGGESTIONS;

  protected readonly purchasedOn = signal(today());
  protected readonly supplier = signal('');
  protected readonly note = signal('');
  protected readonly lines = signal<Line[]>([]);
  protected readonly costs = signal<Cost[]>([{ concept: 'Estampado', amount: '', perUnit: true }]);
  protected readonly saving = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  protected readonly productQuery = signal('');
  protected readonly productResults = signal<SellableDto[] | null>(null);
  private readonly searchProducts = debounced(
    (q) => this.orders.sellable(this.store()?.id ?? '', q),
    // Los productos bajo pedido no llevan stock: no se compran por lote.
    (rows) => this.productResults.set(rows.filter((r) => r.stock !== null)),
  );

  /** Costos ya calculados (lo inválido cuenta como 0 hasta corregirlo). */
  protected readonly breakdown = computed(() =>
    purchaseCosts(
      this.lines().map((l) => ({ quantity: Number(l.quantity) || 0, baseCost: amount(l.baseCost) ?? 0 })),
      this.costs()
        .map((c) => ({ amount: amount(c.amount) ?? 0, perUnit: c.perUnit }))
        .filter((c) => c.amount > 0),
    ),
  );

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
  }

  hasUnsavedChanges(): boolean {
    return !this.saving() && (this.lines().length > 0 || !!this.supplier().trim() || this.costs().some((c) => !!c.amount.trim()));
  }

  protected key(s: SellableDto): string {
    return s.productId + (s.variantId ?? '');
  }

  protected added(s: SellableDto): boolean {
    return this.lines().some((l) => this.key(l.item) === this.key(s));
  }

  protected onProductQuery(value: string): void {
    this.productQuery.set(value);
    this.searchProducts(value.trim());
  }

  protected browseProducts(): void {
    if (this.productResults() === null) this.searchProducts(this.productQuery().trim());
  }

  /** Añade la línea; la lista de resultados sigue abierta para sumar otras tallas seguidas. */
  protected add(s: SellableDto): void {
    if (this.added(s)) return;
    this.lines.update((list) => [...list, { item: s, quantity: '', baseCost: '', costFrom: null }]);
    this.clearError('items');
    // Primero la tabla de prendas lisas; si no tiene esa talla, el costo de otra talla del producto.
    if (this.hasApparel()) void this.fillFromTable(s);
    else this.copySibling(s);
  }

  /** Tallas sin precio en la tabla que esperan copiar el costo de otra talla del producto. */
  private readonly waitingCopy = new Set<string>();

  /**
   * Otra talla del mismo producto suele costar lo mismo: se copia su costo, avisando.
   * Si ninguna tiene costo aún (su consulta no volvió), la talla espera a la primera que lo tenga.
   */
  private copySibling(s: SellableDto): void {
    const sibling = this.lines().find((l) => l.item.productId === s.productId && this.key(l.item) !== this.key(s) && l.baseCost.trim());
    if (!sibling) {
      this.waitingCopy.add(this.key(s));
      return;
    }
    this.waitingCopy.delete(this.key(s));
    this.lines.update((list) =>
      list.map((l) => (this.key(l.item) === this.key(s) && !l.baseCost.trim() ? { ...l, baseCost: sibling.baseCost, costFrom: 'sibling' } : l)),
    );
  }

  /** Cuando una talla recibe su costo de la tabla, las que esperaban copiarlo lo toman. */
  private releaseWaiting(productId: string): void {
    for (const line of this.lines()) {
      if (line.item.productId === productId && this.waitingCopy.has(this.key(line.item))) this.copySibling(line.item);
    }
  }

  /** Costo de la prenda lisa según su tipo, bolsillo y talla (Inventario › Prendas lisas). */
  private async fillFromTable(s: SellableDto): Promise<void> {
    const store = this.store();
    if (!store) return;
    try {
      const [match] = await this.blankPrices.match(store.id, { items: [{ productId: s.productId, variantId: s.variantId }] });
      if (match?.unitCost == null) {
        this.copySibling(s);
        return;
      }
      const cost = match.unitCost.toFixed(2).replace('.', ',');
      // Solo si la persona no escribió otro costo mientras tanto.
      const untouched = (l: Line) => l.costFrom !== null || !l.baseCost.trim();
      this.lines.update((list) =>
        list.map((l) => (this.key(l.item) === this.key(s) && untouched(l) ? { ...l, baseCost: cost, costFrom: 'table' } : l)),
      );
      this.releaseWaiting(s.productId);
    } catch {
      // Sin la tabla, vale la copia de otra talla o el costo a mano.
      this.copySibling(s);
    }
  }

  protected setLine(i: number, field: 'quantity' | 'baseCost', value: string): void {
    this.lines.update((list) => list.map((l, j) => (j === i ? { ...l, [field]: value, ...(field === 'baseCost' ? { costFrom: null } : {}) } : l)));
    const line = this.lines()[i];
    if (field === 'baseCost' && line && value.trim()) this.releaseWaiting(line.item.productId);
    this.clearError(`items.${i}.${field}`);
  }

  protected removeLine(i: number): void {
    this.lines.update((list) => list.filter((_, j) => j !== i));
    this.errors.set({});
  }

  protected setCost(i: number, change: Partial<Cost>): void {
    this.costs.update((list) => list.map((c, j) => (j === i ? { ...c, ...change } : c)));
    for (const field of Object.keys(change)) this.clearError(`costs.${i}.${field}`);
  }

  protected addCost(): void {
    this.costs.update((list) => [...list, { concept: '', amount: '', perUnit: true }]);
  }

  protected removeCost(i: number): void {
    this.costs.update((list) => list.filter((_, j) => j !== i));
    this.errors.set({});
  }

  protected clearError(field: string): void {
    if (this.errors()[field] || this.errors()['form']) {
      this.errors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([k]) => k !== field && k !== 'form')));
    }
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const errors: Record<string, string> = {};
    const lines = this.lines();
    if (!lines.length) errors['items'] = 'Añade al menos un producto';
    lines.forEach((l, i) => {
      if (!/^\d+$/.test(l.quantity.trim()) || Number(l.quantity) < 1) errors[`items.${i}.quantity`] = 'Al menos 1';
      if (amount(l.baseCost) === null) errors[`items.${i}.baseCost`] = 'Ej.: 45 o 45,50';
    });
    // Un costo sin importe ni concepto se ignora (fila vacía).
    const costs = this.costs().filter((c) => c.concept.trim() || c.amount.trim());
    costs.forEach((c) => {
      const i = this.costs().indexOf(c);
      if (!c.concept.trim()) errors[`costs.${i}.concept`] = 'Escribe qué es';
      const n = amount(c.amount);
      if (n === null || n <= 0) errors[`costs.${i}.amount`] = 'Ej.: 15 o 12,50';
    });
    if (!this.purchasedOn()) errors['purchasedOn'] = 'Elige la fecha';
    if (Object.keys(errors).length) {
      this.errors.set({ ...errors, form: 'Revisa los campos marcados' });
      return;
    }
    const input: PurchaseInput = {
      purchasedOn: this.purchasedOn(),
      supplier: this.supplier().trim() || null,
      note: this.note().trim() || null,
      items: lines.map((l) => ({
        productId: l.item.productId,
        variantId: l.item.variantId,
        quantity: Number(l.quantity),
        baseCost: amount(l.baseCost) ?? 0,
      })),
      costs: costs.map((c) => ({ concept: c.concept.trim(), amount: amount(c.amount) ?? 0, perUnit: c.perUnit })),
    };
    this.saving.set(true);
    try {
      const saved = await this.api.create(store.id, input);
      this.toast.ok(`Compra ${formatPurchaseNumber(saved.number)} registrada: ${saved.units} unidades sumadas al stock`, {
        label: 'Ver compra',
        commands: ['/tienda', store.id, 'inventario', 'compras', saved.id],
      });
      await this.router.navigate(['/tienda', store.id, 'inventario', 'compras']);
    } catch (e) {
      // Los costos vacíos no se enviaron: los índices de costs.N del error se refieren a `costs`.
      const fields = apiFields(e);
      const remapped = Object.fromEntries(
        Object.entries(fields).map(([k, v]) => {
          const m = /^costs\.(\d+)\.(.+)$/.exec(k);
          return m ? [`costs.${this.costs().indexOf(costs[Number(m[1])])}.${m[2]}`, v] : [k, v];
        }),
      );
      this.errors.set({ ...remapped, form: apiMessage(e, 'No se pudo registrar la compra. Inténtalo otra vez') });
      this.saving.set(false);
    }
  }
}
