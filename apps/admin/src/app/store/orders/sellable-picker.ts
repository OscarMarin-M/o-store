import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import type { SellableDto } from '@o-stores/contracts';
import { debounced } from '../../core/debounced';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from './orders-api';

export const sellableKey = (s: { productId: string; variantId: string | null }) => `${s.productId}/${s.variantId ?? ''}`;
export const sellableLabel = (s: { name: string; variantLabel: string | null }) => (s.variantLabel ? `${s.name} (${s.variantLabel})` : s.name);

/**
 * Busca un producto (con su variante) por nombre o código y lo elige con un clic; Enter con
 * el código exacto también vale (lector de códigos).
 *   <os-sellable-picker label="Producto que se lleva" [added]="keys" (picked)="add($event)" />
 */
@Component({
  selector: 'os-sellable-picker',
  imports: [OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <os-field [label]="label()" labelHidden icon="search" [hint]="hint()" [error]="error()">
      <input
        #box
        osControl
        type="search"
        autocomplete="off"
        placeholder="Buscar por nombre o código"
        [value]="query()"
        (focus)="open()"
        (input)="onQuery($any($event.target).value)"
        (keydown.enter)="onEnter($event)"
      />
    </os-field>
    @if (results(); as rows) {
      @if (rows.length) {
        <ul aria-label="Productos encontrados">
          @for (s of rows; track key(s)) {
            <li>
              <button type="button" [disabled]="s.stock === 0" (click)="pick(s)">
                @if (s.coverUrl) {
                  <img [src]="s.coverUrl" alt="" loading="lazy" />
                } @else {
                  <span class="no-photo" aria-hidden="true"></span>
                }
                <span class="main">
                  <span class="name">{{ s.name }}@if (s.variantLabel) {<span class="os-muted">, {{ s.variantLabel }}</span>}</span>
                  <span class="os-mono os-muted code">{{ s.code }}</span>
                </span>
                <span class="price">{{ money(s.priceBob) }}</span>
                <span class="os-muted stock">{{ s.stock === null ? 'Bajo pedido' : s.stock === 0 ? 'Agotado' : 'Quedan ' + s.stock }}</span>
                <mat-icon aria-hidden="true">{{ added().includes(key(s)) ? 'check' : 'add' }}</mat-icon>
              </button>
            </li>
          }
        </ul>
      } @else {
        <p class="os-muted none">{{ query().trim() ? 'Nada coincide con «' + query().trim() + '».' : 'Todavía no hay productos para vender.' }}</p>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--os-space-2);
      min-width: 0;
    }

    ul {
      max-height: 300px;
      margin: 0;
      padding: var(--os-space-1);
      overflow-y: auto;
      border: 1px solid var(--os-color-line);
      border-radius: var(--os-radius-field);
      background: var(--os-color-bg);
      list-style: none;
    }

    button {
      display: flex;
      align-items: center;
      gap: var(--os-space-3);
      width: 100%;
      min-height: 52px;
      padding: var(--os-space-2);
      border: 0;
      border-radius: var(--os-radius-field);
      background: none;
      color: var(--os-color-text);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    button:hover:not(:disabled) {
      background: var(--os-color-surface-raised);
    }

    button:focus-visible {
      outline: 2px solid var(--os-color-focus);
      outline-offset: -2px;
    }

    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }

    img,
    .no-photo {
      flex: none;
      width: 40px;
      height: 40px;
      border-radius: var(--os-radius-field);
      object-fit: cover;
      background: var(--os-color-surface-raised);
    }

    mat-icon {
      flex: none;
      color: var(--os-color-text-muted);
    }

    .main {
      display: grid;
      flex: 1;
      min-width: 0;
    }

    .name {
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .name .os-muted {
      font-weight: 400;
    }

    .code,
    .stock {
      font-size: var(--os-text-sm);
    }

    .price {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .stock {
      min-width: 80px;
      text-align: right;
    }

    .none {
      margin: 0;
    }

    @media (max-width: 560px) {
      .stock {
        display: none;
      }
    }
  `,
})
export class SellablePicker {
  private readonly api = inject(OrdersApi);
  private readonly stores = inject(StoresService);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  readonly label = input.required<string>();
  readonly hint = input<string>('Nombre o código del producto.');
  readonly error = input<string | null | undefined>(null);
  /** Claves (`sellableKey`) de lo que ya está puesto, para marcarlo. */
  readonly added = input<readonly string[]>([]);
  readonly picked = output<SellableDto>();

  protected readonly query = signal('');
  protected readonly results = signal<SellableDto[] | null>(null);
  protected readonly key = sellableKey;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  private readonly storeId = computed(() => this.stores.active()?.id ?? '');
  private readonly search = debounced(
    (q) => this.api.sellable(this.storeId(), q),
    (rows) => this.results.set(rows),
  );

  protected open(): void {
    if (this.results() === null) this.search(this.query().trim());
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    this.search(value.trim());
  }

  protected async onEnter(event: Event): Promise<void> {
    event.preventDefault();
    const q = this.query().trim();
    if (!q) return;
    const rows = await this.api.sellable(this.storeId(), q).catch(() => [] as SellableDto[]);
    const found = rows.find((r) => r.code.toLowerCase() === q.toLowerCase()) ?? (rows.length === 1 ? rows[0] : null);
    if (found && found.stock !== 0) this.pick(found);
    else this.results.set(rows);
  }

  /** Lo entrega y cierra la lista, lista para buscar otro. */
  protected pick(s: SellableDto): void {
    this.picked.emit(s);
    this.query.set('');
    this.results.set(null);
    this.box()?.nativeElement.blur();
  }
}
