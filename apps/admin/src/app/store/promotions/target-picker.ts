import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { CategoryDto, ProductListItemDto } from '@o-stores/contracts';
import { debounced } from '../../core/debounced';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { ProductsApi } from '../products/products-api';
import type { Target } from './promotion-name';

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Elige categorías y productos en un solo buscador; lo elegido queda debajo y se quita con un clic. */
@Component({
  selector: 'os-target-picker',
  imports: [OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <os-field [label]="label()" labelHidden icon="search" hint="Una categoría entera o productos sueltos. Ej.: Poleras" [error]="error()">
      <input
        osControl
        type="search"
        autocomplete="off"
        placeholder="Buscar categoría o producto"
        [value]="query()"
        (focus)="open()"
        (input)="onQuery($any($event.target).value)"
        (keydown.enter)="$event.preventDefault()"
      />
    </os-field>
    @if (products(); as rows) {
      @if (categoryResults().length || rows.length) {
        <ul class="found" aria-label="Encontrados">
          @for (c of categoryResults(); track c.id) {
            <li>
              <button type="button" [disabled]="has(c.id)" (click)="add('category', c)">
                <span class="no-photo"><mat-icon aria-hidden="true">category</mat-icon></span>
                <span class="main"><span class="name">{{ c.name }}</span><span class="os-muted code">Toda la categoría</span></span>
                <mat-icon aria-hidden="true">{{ has(c.id) ? 'check' : 'add' }}</mat-icon>
              </button>
            </li>
          }
          @for (p of rows; track p.id) {
            <li>
              <button type="button" [disabled]="has(p.id)" (click)="add('product', p)">
                @if (p.coverUrl) {
                  <img [src]="p.coverUrl" alt="" loading="lazy" />
                } @else {
                  <span class="no-photo" aria-hidden="true"></span>
                }
                <span class="main"><span class="name">{{ p.name }}</span><span class="os-mono os-muted code">{{ p.code }}</span></span>
                <span class="price">{{ money(p) }}</span>
                <mat-icon aria-hidden="true">{{ has(p.id) ? 'check' : 'add' }}</mat-icon>
              </button>
            </li>
          }
        </ul>
      } @else {
        <p class="os-muted none">Nada coincide con «{{ query().trim() }}».</p>
      }
    }
    @if (value().length) {
      <ul class="chosen" aria-label="Elegidos">
        @for (t of value(); track t.id) {
          <li>
            <mat-icon aria-hidden="true">{{ t.type === 'category' ? 'category' : 'sell' }}</mat-icon>
            {{ t.name }}
            <button type="button" class="os-icon-button" [attr.aria-label]="'Quitar ' + t.name" title="Quitar" (click)="remove(t.id)">
              <mat-icon>close</mat-icon>
            </button>
          </li>
        }
      </ul>
    }
  `,
  styleUrls: ['../../ui/picker.scss', './target-picker.scss'],
})
export class TargetPicker {
  private readonly api = inject(ProductsApi);
  private readonly stores = inject(StoresService);

  readonly label = input.required<string>();
  readonly value = input.required<readonly Target[]>();
  readonly categories = input.required<readonly CategoryDto[]>();
  readonly error = input<string | null | undefined>(null);
  readonly changed = output<Target[]>();

  protected readonly query = signal('');
  protected readonly products = signal<ProductListItemDto[] | null>(null);
  protected readonly categoryResults = computed(() => {
    const q = plain(this.query().trim());
    return this.categories().filter((c) => plain(c.name).includes(q)).slice(0, 8);
  });
  private readonly search = debounced(
    (q) => this.api.list(this.stores.active()?.id ?? '', { q, pageSize: 25 }),
    (page) => this.products.set(page.items.filter((p) => p.status !== 'archived')),
  );

  protected money(p: ProductListItemDto): string {
    return formatMoney(p.price, p.priceCurrency);
  }

  protected has(id: string): boolean {
    return this.value().some((t) => t.id === id);
  }

  protected open(): void {
    if (this.products() === null) this.search(this.query().trim());
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    this.search(value.trim());
  }

  protected add(type: Target['type'], item: { id: string; name: string }): void {
    this.changed.emit([...this.value(), { type, id: item.id, name: item.name }]);
    this.query.set('');
    this.products.set(null);
  }

  protected remove(id: string): void {
    this.changed.emit(this.value().filter((t) => t.id !== id));
  }
}
