import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { PURCHASE_SORTS, formatPurchaseNumber, type LotResultsDto } from '@o-stores/contracts';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI, injectListState, listData } from '../../ui/ui';
import { PurchasesApi } from './purchases-api';

/** «10 dic 2026» desde AAAA-MM-DD (sin pasar por la zona horaria). */
export function formatPurchaseDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d));
}

/** Parte de lo invertido que ya volvió con las ventas, de 0 a 100. */
export function recoveredShare(revenue: number, invested: number): number {
  return invested > 0 ? Math.min(100, Math.round((revenue / invested) * 100)) : 0;
}

/** «Ya recuperaste lo invertido y Bs 300 más» o «Te faltan Bs 1.200 para recuperarlo». */
export function recoveredText(revenue: number, invested: number, money: (n: number) => string): string {
  const diff = Math.round((revenue - invested) * 100) / 100;
  if (diff > 0) return `Ya recuperaste lo invertido y ${money(diff)} más`;
  if (diff === 0) return 'Ya recuperaste lo invertido';
  return `Te faltan ${money(-diff)} para recuperarlo`;
}

/** Inventario › Compras: lotes registrados, con su costo y cómo van. Solo el dueño. */
@Component({
  selector: 'os-purchases-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store(); as store) {
      <a class="os-back" [routerLink]="['/tienda', store.id, 'inventario']"><mat-icon>arrow_back</mat-icon>Volver a Inventario</a>
      <header class="os-page-header">
        <div>
          <h1>Compras</h1>
          <p class="os-muted lead">Cada lote que llega: suma el stock y guarda cuánto te costó cada unidad, con la manufactura.</p>
        </div>
        <div class="actions">
          <a mat-flat-button class="os-primary" [routerLink]="['/tienda', store.id, 'inventario', 'compras', 'nueva']">
            <mat-icon>add</mat-icon>Registrar compra
          </a>
        </div>
      </header>

      @if (overview.value(); as o) {
        @if (o.lots) {
          <div class="os-figures" role="list" aria-label="Todas tus compras">
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Invertido</span>
              <span class="os-figure-value">{{ money(o.invested) }}</span>
              <span class="os-muted note">{{ o.lots }} {{ o.lots === 1 ? 'compra' : 'compras' }}, {{ o.units }} {{ o.units === 1 ? 'unidad' : 'unidades' }}</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Cobrado de lo vendido</span>
              <span class="os-figure-value">{{ money(o.revenue) }}</span>
              <span class="os-share" aria-hidden="true"><span [style.width.%]="share(o.revenue, o.invested)"></span></span>
              <span class="os-muted note">{{ recovered(o.revenue, o.invested) }}</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Ganancia</span>
              <span class="os-figure-value">{{ money(o.profit) }}</span>
              <span class="os-muted note">De {{ o.sold }} {{ o.sold === 1 ? 'vendida' : 'vendidas' }}: lo cobrado menos lo que costaron</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">En stock</span>
              <span class="os-figure-value">{{ o.remaining }}</span>
              <span class="os-muted note">{{ stockNote(o) }}</span>
            </div>
          </div>
          <p class="os-muted how">Cada venta sale de la compra más antigua que aún tiene esa prenda; así cada compra sabe cuánto vendió y ganó.</p>
        }
      }

      <div class="os-list-toolbar">
        <os-field class="search" label="Buscar compras" labelHidden icon="search">
          <input osControl type="search" placeholder="Proveedor, producto o número" [value]="list.q()" (input)="list.search($any($event.target).value)" />
        </os-field>
      </div>

      @switch (purchases.status()) {
        @case ('error') {
          <os-notice kind="error">
            No se pudieron cargar las compras.
            <button mat-button type="button" (click)="purchases.reload()"><mat-icon>refresh</mat-icon>Reintentar</button>
          </os-notice>
        }
        @default {
          @if (purchases.data(); as d) {
            @if (d.items.length) {
              <div class="os-panel os-table-wrap" [attr.aria-busy]="purchases.status() === 'loading'">
                <table class="os-table">
                  <thead>
                    <tr>
                      <th scope="col">Compra</th>
                      <th osSort="purchasedOn" [list]="list">Fecha</th>
                      <th scope="col">Productos</th>
                      <th scope="col" class="os-num">Vendidas</th>
                      <th scope="col" class="os-num">Costo total</th>
                      <th scope="col" class="os-num">Ganancia</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (p of d.items; track p.id) {
                      <tr data-link (click)="open(p.id)" [class.cancelled]="p.cancelledAt">
                        <td class="os-cell-main">
                          <a class="name" [routerLink]="['/tienda', store.id, 'inventario', 'compras', p.id]" (click)="$event.stopPropagation()">{{ number(p.number) }}</a>
                          @if (p.supplier) { <span class="os-muted">{{ p.supplier }}</span> }
                          @if (p.cancelledAt) { <os-badge tone="neutral">Anulada</os-badge> }
                        </td>
                        <td class="os-muted" data-label="Fecha">{{ day(p.purchasedOn) }}</td>
                        <td data-label="Productos">{{ p.products }}</td>
                        <td class="os-num sold" data-label="Vendidas">
                          @if (p.results; as r) {
                            <span>{{ r.sold }} de {{ p.units }}</span>
                            <span class="os-share" aria-hidden="true"><span [style.width.%]="share(r.sold, p.units)"></span></span>
                          } @else {
                            {{ p.units }} unidades
                          }
                        </td>
                        <td class="os-num" data-label="Costo">{{ money(p.total) }}</td>
                        <td class="os-num" data-label="Ganancia">{{ p.results ? money(p.results.profit) : '—' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <os-pager [list]="list" [data]="d" noun="compras" />
            } @else if (list.q()) {
              <os-empty icon="search_off" [heading]="'Ninguna compra coincide con «' + list.q() + '»'">
                Busca por proveedor, producto o número.
                <button mat-button osEmptyAction type="button" (click)="list.clearFilters()"><mat-icon>filter_alt_off</mat-icon>Quitar la búsqueda</button>
              </os-empty>
            } @else {
              <os-empty icon="inventory" heading="Aún no registraste compras">
                Cuando llegue un lote (por ejemplo, sudaderas ya estampadas en S, M y XL), regístralo: suma el stock y te dice cuánto costó cada una.
                <a mat-button osEmptyAction [routerLink]="['/tienda', store.id, 'inventario', 'compras', 'nueva']"><mat-icon>add</mat-icon>Registrar la primera</a>
              </os-empty>
            }
          } @else {
            <p class="os-muted">Cargando compras…</p>
          }
        }
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .os-figures { margin-bottom: var(--os-space-2); }
    .os-figure .note { font-size: var(--os-text-sm); }
    .os-figure .os-share { margin-top: var(--os-space-1); }
    .how { margin: 0 0 var(--os-space-4); font-size: var(--os-text-sm); }
    .sold > span { display: block; }
    .sold .os-share { width: 96px; margin: 4px 0 0 auto; }
    .search { width: min(360px, 100%); }
    .name { font-weight: 600; text-decoration: none; }
    .os-cell-main > * { display: block; }
    .os-cell-main os-badge { display: inline-flex; margin-top: var(--os-space-1); }
    tr.cancelled td:not(.os-cell-main) { text-decoration: line-through; color: var(--os-color-text-muted); }
  `,
})
export class PurchasesPage {
  private readonly api = inject(PurchasesApi);
  private readonly router = inject(Router);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly day = formatPurchaseDay;
  protected readonly number = formatPurchaseNumber;
  protected readonly share = recoveredShare;
  protected readonly recovered = (revenue: number, invested: number) => recoveredText(revenue, invested, this.money);

  protected readonly overview = resource({
    params: () => this.store()?.id,
    loader: ({ params }) => this.api.overview(params),
  });

  protected stockNote(o: LotResultsDto): string {
    const parts = [`Costaron ${this.money(o.remainingCost)}`];
    if (o.reserved) parts.push(`${o.reserved} ${o.reserved === 1 ? 'apartada' : 'apartadas'} en pedidos sin pagar`);
    if (o.lost) parts.push(`${o.lost} ${o.lost === 1 ? 'perdida' : 'perdidas'} (${this.money(o.lostCost)})`);
    return parts.join('. ');
  }

  protected readonly list = injectListState({
    sorts: PURCHASE_SORTS,
    sort: 'purchasedOn',
    dir: 'desc',
    firstDir: { purchasedOn: 'desc' },
    filters: {},
  });

  protected readonly purchases = listData(
    () => {
      const id = this.store()?.id;
      if (!id) return undefined;
      return {
        storeId: id,
        query: { q: this.list.q() || undefined, page: this.list.page(), pageSize: this.list.pageSize(), sort: this.list.sort(), dir: this.list.dir() },
      };
    },
    ({ storeId, query }) => this.api.list(storeId, query),
    { state: this.list },
  );

  protected open(id: string): void {
    void this.router.navigate(['/tienda', this.store()?.id, 'inventario', 'compras', id]);
  }
}
