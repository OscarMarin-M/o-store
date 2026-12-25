import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import {
  formatPurchaseNumber,
  MANUAL_STOCK_REASONS,
  MANUAL_STOCK_REASON_INFO,
  STOCK_MOVEMENT_SORTS,
  STOCK_REASON_LABELS,
  formatOrderNumber,
  type ManualStockReason,
  type SellableDto,
  type StockMovementDto,
  type StockReason,
} from '@o-stores/contracts';
import { AuthService } from '../../core/auth.service';
import { apiFields, apiMessage, formErrors } from '../../core/api-error';
import { formatDateTime } from '../../core/dates';
import { debounced } from '../../core/debounced';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload, type HasUnsavedChanges } from '../../core/unsaved';
import { OS_UI, injectListState, listData } from '../../ui/ui';
import { OrdersApi } from '../orders/orders-api';
import { InventoryApi } from './inventory-api';

/** Filtros de un clic sobre el motivo; «Todos» incluye también las ediciones de pedidos. */
const REASON_FILTERS: { value: '' | StockReason; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'sale', label: 'Ventas' },
  { value: 'purchase', label: 'Compras' },
  { value: 'restock', label: 'Entradas' },
  { value: 'count', label: 'Conteos' },
  { value: 'loss', label: 'Mermas' },
  { value: 'return', label: 'Devoluciones' },
  { value: 'exchange', label: 'Cambios' },
  { value: 'cancel', label: 'Cancelados' },
  { value: 'edit', label: 'Ediciones' },
];

const SHOWN_FIELDS = ['productId', 'variantId', 'reason', 'quantity', 'note'] as const;

/**
 * Inventario: el historial de cada cambio de stock (ventas, cancelaciones,
 * entradas, conteos, mermas y ediciones) y el registro a mano de los tres
 * últimos. El historial empieza cuando se activó esta sección.
 */
@Component({
  selector: 'os-inventory-page',
  imports: [MatButtonModule, MatIconModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inventory-page.html',
  styleUrl: './inventory-page.scss',
})
export class InventoryPage implements HasUnsavedChanges {
  private readonly api = inject(InventoryApi);
  private readonly orders = inject(OrdersApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);

  protected readonly store = computed(() => this.stores.active());
  protected readonly when = formatDateTime;
  protected readonly orderNumber = formatOrderNumber;
  protected readonly purchaseNumber = formatPurchaseNumber;
  private readonly auth = inject(AuthService);
  /** Compras (con costos): solo el dueño. */
  protected readonly isOwner = computed(() => {
    const role = this.auth.roleIn(this.store()?.id ?? '');
    return role === 'store_owner' || role === 'super_admin';
  });
  protected readonly reasonLabels = STOCK_REASON_LABELS;
  protected readonly reasonFilters = REASON_FILTERS;
  protected readonly manualReasons = MANUAL_STOCK_REASONS;
  protected readonly manualInfo = MANUAL_STOCK_REASON_INFO;

  protected readonly list = injectListState({
    sorts: STOCK_MOVEMENT_SORTS,
    sort: 'createdAt',
    dir: 'desc',
    firstDir: { createdAt: 'desc' },
    filters: { motivo: '', producto: '' },
  });

  protected readonly movements = listData(
    () => {
      const id = this.store()?.id;
      if (!id) return undefined;
      const f = this.list.filters();
      return {
        storeId: id,
        query: {
          q: this.list.q() || undefined,
          reason: (f.motivo || undefined) as StockReason | undefined,
          productId: f.producto || undefined,
          page: this.list.page(),
          pageSize: this.list.pageSize(),
          sort: this.list.sort(),
          dir: this.list.dir(),
        },
      };
    },
    ({ storeId, query }) => this.api.movements(storeId, query),
    { state: this.list },
  );

  /** Nombre del producto filtrado (sale de la primera fila). */
  protected readonly filteredProduct = computed(() => {
    const id = this.list.filters().producto;
    if (!id) return null;
    return this.movements.data()?.items.find((m) => m.productId === id)?.productName ?? 'un producto';
  });

  // ---- Registrar movimiento ----

  protected readonly formOpen = signal(false);
  protected readonly productQuery = signal('');
  protected readonly productResults = signal<SellableDto[] | null>(null);
  protected readonly chosen = signal<SellableDto | null>(null);
  protected readonly reason = signal<ManualStockReason>('restock');
  protected readonly quantity = signal('');
  protected readonly note = signal('');
  protected readonly saving = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  private readonly searchProducts = debounced(
    (q) => this.orders.sellable(this.store()?.id ?? '', q),
    // Los productos bajo pedido no llevan stock: no se ofrecen.
    (rows) => this.productResults.set(rows.filter((r) => r.stock !== null)),
  );

  protected readonly quantityNumber = computed(() => {
    const t = this.quantity().trim();
    return /^\d+$/.test(t) ? Number(t) : null;
  });

  /** Cómo quedaría el stock, para confirmarlo antes de guardar. */
  protected readonly preview = computed(() => {
    const item = this.chosen();
    const q = this.quantityNumber();
    if (!item || item.stock === null || q === null) return null;
    const after = this.reason() === 'restock' ? item.stock + q : this.reason() === 'loss' ? item.stock - q : q;
    return { before: item.stock, after };
  });

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
  }

  hasUnsavedChanges(): boolean {
    return this.formOpen() && !this.saving() && Boolean(this.chosen() || this.quantity().trim() || this.note().trim());
  }

  protected openForm(): void {
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.resetForm();
  }

  protected onProductQuery(value: string): void {
    this.productQuery.set(value);
    this.searchProducts(value.trim());
  }

  protected browseProducts(): void {
    if (this.productResults() === null) this.searchProducts(this.productQuery().trim());
  }

  protected choose(s: SellableDto): void {
    this.chosen.set(s);
    this.productQuery.set('');
    this.productResults.set(null);
    this.errors.set({});
  }

  protected setReason(r: ManualStockReason): void {
    this.reason.set(r);
    this.clearError('quantity');
  }

  protected async save(): Promise<void> {
    const store = this.store();
    const item = this.chosen();
    if (!store || this.saving()) return;
    const errors: Record<string, string> = {};
    if (!item) errors['productId'] = 'Elige un producto';
    const q = this.quantityNumber();
    if (q === null) errors['quantity'] = 'Escribe un número entero. Ej.: 12';
    else if (q === 0 && this.reason() !== 'count') errors['quantity'] = 'Al menos 1';
    if (Object.keys(errors).length || !item || q === null) {
      this.errors.set(errors);
      return;
    }
    this.saving.set(true);
    try {
      const saved = await this.api.record(store.id, {
        productId: item.productId,
        variantId: item.variantId,
        reason: this.reason(),
        quantity: q,
        note: this.note().trim() || null,
      });
      this.toast.ok(`${productLabel(saved)}: stock en ${saved.stockAfter}.`);
      this.resetForm();
      this.movements.reload();
    } catch (error) {
      const shown = formErrors(apiFields(error), SHOWN_FIELDS);
      if (!Object.keys(shown).length) shown['form'] = apiMessage(error, 'No se pudo registrar el movimiento');
      this.errors.set(shown);
    } finally {
      this.saving.set(false);
    }
  }

  private resetForm(): void {
    this.chosen.set(null);
    this.quantity.set('');
    this.note.set('');
    this.productQuery.set('');
    this.productResults.set(null);
    this.errors.set({});
  }

  protected clearError(field: string): void {
    if (!this.errors()[field]) return;
    this.errors.update((errors) => {
      const next = { ...errors };
      delete next[field];
      return next;
    });
  }

  protected sellableLabel(s: SellableDto): string {
    return s.variantLabel ? `${s.name}, ${s.variantLabel}` : s.name;
  }

  /** Sin persona: lo hizo la tienda online (venta) o el vencimiento automático (cancelación). */
  protected who(m: StockMovementDto): string {
    if (m.createdByEmail) return m.createdByEmail;
    if (m.reason === 'sale') return 'Tienda online';
    if (m.reason === 'cancel') return 'Automático';
    return '';
  }

  protected signed(n: number): string {
    return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
  }
}

function productLabel(m: StockMovementDto): string {
  return m.variantLabel ? `${m.productName} (${m.variantLabel})` : m.productName;
}
