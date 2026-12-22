import { ChangeDetectionStrategy, Component, computed, inject, input, resource, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { formatPurchaseNumber, type PurchaseDto } from '@o-stores/contracts';
import { AdminTitleStrategy } from '../../core/title.strategy';
import { apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { formatDateTime } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { formatPurchaseDay } from './purchases-page';
import { PurchasesApi } from './purchases-api';

/** Una compra: qué llegó, cuánto costó cada unidad y de qué se compone. */
@Component({
  selector: 'os-purchase-detail-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store(); as store) {
      <a class="os-back" [routerLink]="['/tienda', store.id, 'inventario', 'compras']"><mat-icon>arrow_back</mat-icon>Volver a Compras</a>
      @switch (purchase.status()) {
        @case ('error') { <os-notice kind="error">No se pudo cargar la compra.</os-notice> }
        @case ('loading') { <p class="os-muted">Cargando…</p> }
        @default {
          @if (view(); as p) {
            <header class="os-page-header">
              <div>
                <h1>Compra {{ number(p.number) }} @if (p.cancelledAt) { <os-badge tone="neutral">Anulada</os-badge> }</h1>
                <p class="os-muted">{{ day(p.purchasedOn) }}{{ p.supplier ? ', ' + p.supplier : '' }}. Registrada por {{ p.createdByEmail ?? 'el equipo' }}.</p>
              </div>
              @if (!p.cancelledAt) {
                <div class="actions">
                  <button mat-button class="os-danger" type="button" [disabled]="busy()" (click)="cancel(p)"><mat-icon>block</mat-icon>Anular compra</button>
                </div>
              }
            </header>
            @if (error(); as e) { <os-notice class="message" kind="error">{{ e }}</os-notice> }
            @if (p.cancelledAt) {
              <os-notice class="message" kind="warning">Anulada el {{ when(p.cancelledAt) }} por {{ p.cancelledByEmail ?? 'el equipo' }}. Su stock se restó.</os-notice>
            }
            <div class="detail">
              <os-card heading="Productos" icon="checkroom" [flush]="true">
                <div class="os-table-wrap">
                  <table class="os-table">
                    <thead>
                      <tr>
                        <th scope="col">Producto</th>
                        <th scope="col" class="os-num">Cantidad</th>
                        <th scope="col" class="os-num">Costo de compra</th>
                        <th scope="col" class="os-num">Costo c/u</th>
                        <th scope="col" class="os-num">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (i of p.items; track $index) {
                        <tr>
                          <td class="os-cell-main">
                            <a [routerLink]="['/tienda', store.id, 'productos', i.productId]">{{ i.productName }}</a>
                            <span class="os-muted">{{ i.variantLabel ?? 'Sin variantes' }}</span>
                          </td>
                          <td class="os-num" data-label="Cantidad">{{ i.quantity }}</td>
                          <td class="os-num os-muted" data-label="Costo de compra">{{ money(i.baseCost) }}</td>
                          <td class="os-num strong" data-label="Costo c/u">{{ money(i.unitCost) }}</td>
                          <td class="os-num" data-label="Subtotal">{{ money(i.unitCost * i.quantity) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              </os-card>
              <div class="side">
                <os-card heading="Manufactura y otros costos" icon="precision_manufacturing">
                  @if (p.costs.length) {
                    <dl class="os-totals">
                      @for (c of p.costs; track $index) {
                        <dt>{{ c.concept }} <span class="os-muted">({{ c.perUnit ? 'por unidad' : 'todo el lote' }})</span></dt>
                        <dd>{{ money(c.amount) }}</dd>
                      }
                    </dl>
                  } @else {
                    <p class="os-muted">Sin costos aparte: el costo es el de cada línea.</p>
                  }
                </os-card>
                <os-card heading="Totales" icon="calculate">
                  <dl class="os-totals">
                    <dt>Unidades</dt><dd>{{ p.units }}</dd>
                    <dt>Manufactura por unidad</dt><dd>{{ money(p.sharedPerUnit) }}</dd>
                    <dt class="os-total">Costo total</dt><dd class="os-total">{{ money(p.total) }}</dd>
                  </dl>
                </os-card>
                @if (p.note) {
                  <os-card heading="Nota" icon="sticky_note_2"><p class="note">{{ p.note }}</p></os-card>
                }
              </div>
            </div>
          }
        }
      }
    }
  `,
  styles: `
    h1 os-badge { vertical-align: middle; margin-left: var(--os-space-2); }
    .message { display: block; margin-bottom: var(--os-space-4); }
    .detail { display: grid; gap: var(--os-space-4); align-items: start; }
    @media (min-width: 960px) { .detail { grid-template-columns: minmax(0, 1fr) 340px; } }
    .side { display: grid; gap: var(--os-space-4); }
    .os-cell-main > * { display: block; }
    .strong { font-weight: 700; }
    .note { margin: 0; white-space: pre-wrap; }
  `,
})
export class PurchaseDetailPage {
  private readonly api = inject(PurchasesApi);
  private readonly stores = inject(StoresService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly titles = inject(AdminTitleStrategy);
  readonly purchaseId = input.required<string>();
  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly day = formatPurchaseDay;
  protected readonly when = formatDateTime;
  protected readonly number = formatPurchaseNumber;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly purchase = resource({
    params: () => {
      const store = this.store();
      return store ? { storeId: store.id, id: this.purchaseId() } : undefined;
    },
    loader: async ({ params }) => {
      const p = await this.api.get(params.storeId, params.id);
      this.titles.setPage(`Compra ${formatPurchaseNumber(p.number)}`);
      return p;
    },
  });
  /** Tras anular, la versión nueva (sin volver a pedirla). */
  private readonly updated = signal<PurchaseDto | null>(null);
  protected readonly view = computed(() => this.updated() ?? this.purchase.value() ?? null);

  protected async cancel(p: PurchaseDto): Promise<void> {
    const store = this.store();
    if (!store) return;
    const ok = await this.confirm.ask({
      title: `¿Anular la compra ${formatPurchaseNumber(p.number)}?`,
      message: `Se restan del stock sus ${p.units} unidades. Si ya vendiste parte, no se podrá: corrige el stock con un conteo. La compra queda en la lista como anulada.`,
      confirmLabel: 'Anular compra',
      destructive: true,
    });
    if (!ok) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.updated.set(await this.api.cancel(store.id, p.id));
      this.toast.ok(`Compra ${formatPurchaseNumber(p.number)} anulada`);
    } catch (e) {
      this.error.set(apiMessage(e, 'No se pudo anular. Inténtalo otra vez'));
    } finally {
      this.busy.set(false);
    }
  }
}
