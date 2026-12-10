import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ACTION_ORIGIN_LABELS,
  ACTION_ORIGINS,
  formatOrderNumber,
  type ActionOrigin,
  type ActivityItemDto,
  type DayActivityDto,
} from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { TIME_ZONE } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { addDays, isIsoDay, periodName, todayInLaPaz } from './report-dates';
import { CHANNEL_LABELS, ReportsApi } from './reports-api';

const ORIGIN_ICONS: Record<ActionOrigin, string> = {
  online: 'storefront',
  whatsapp: 'chat',
  admin: 'admin_panel_settings',
  counter: 'point_of_sale',
  system: 'schedule',
};

const time = new Intl.DateTimeFormat('es-BO', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });

/**
 * Reportes › un día: lo que se vendió y todo lo que pasó, con quién lo hizo y
 * por dónde (tienda online, WhatsApp, admin, mostrador o automático). Solo el dueño.
 */
@Component({
  selector: 'os-day-activity-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store(); as store) {
      <a class="os-back" [routerLink]="['/tienda', store.id, 'reportes']" [queryParams]="back()">
        <mat-icon aria-hidden="true">arrow_back</mat-icon>Volver a Reportes
      </a>
      <header class="os-page-header">
        <div>
          <h1>{{ title() }}</h1>
          <p class="os-muted lead">Todo lo que pasó este día, quién lo hizo y por dónde. Las ventas cuentan el día en que se pagaron.</p>
        </div>
        <div class="actions">
          <a mat-stroked-button [routerLink]="['..', previous()]" [queryParams]="back()"><mat-icon>chevron_left</mat-icon>Día anterior</a>
          @if (next(); as n) {
            <a mat-stroked-button [routerLink]="['..', n]" [queryParams]="back()">Día siguiente<mat-icon iconPositionEnd>chevron_right</mat-icon></a>
          }
        </div>
      </header>

      @if (error(); as e) {
        <os-notice kind="error">{{ e }}.</os-notice>
      }

      @if (data(); as d) {
        <div [class.busy]="loading()" [attr.aria-busy]="loading()">
          <div class="os-figures" role="list" aria-label="Resumen del día">
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Ventas</span>
              <span class="os-figure-value">{{ money(d.summary.revenue) }}</span>
              <span class="os-muted">{{ d.summary.sales }} {{ d.summary.sales === 1 ? 'pedido pagado' : 'pedidos pagados' }}</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Pedidos nuevos</span>
              <span class="os-figure-value">{{ d.summary.newOrders }}</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Entregados</span>
              <span class="os-figure-value">{{ d.summary.delivered }}</span>
            </div>
            <div class="os-panel os-figure" role="listitem">
              <span class="os-muted">Cancelados</span>
              <span class="os-figure-value">{{ d.summary.cancelled }}</span>
            </div>
          </div>

          @if (d.summary.byChannel.length) {
            <ul class="channels" aria-label="Ventas por canal">
              @for (c of d.summary.byChannel; track c.channel) {
                <li>
                  <span>{{ channelLabel(c.channel) }}</span>
                  <strong>{{ money(c.revenue) }}</strong>
                  <span class="os-muted">{{ c.sales }} {{ c.sales === 1 ? 'pedido' : 'pedidos' }}</span>
                </li>
              }
            </ul>
          }

          @if (d.items.length) {
            <div class="os-list-toolbar">
              <div class="os-segmented" role="group" aria-label="Por dónde">
                <button type="button" [attr.aria-pressed]="origin() === null" (click)="origin.set(null)">Todo ({{ d.items.length }})</button>
                @for (o of origins(); track o.key) {
                  <button type="button" [attr.aria-pressed]="origin() === o.key" (click)="origin.set(o.key)">{{ o.label }} ({{ o.count }})</button>
                }
              </div>
            </div>
            <div class="os-panel os-table-wrap">
              <table class="os-table">
                <thead>
                  <tr>
                    <th>Hora</th>
                    <th>Qué pasó</th>
                    <th>Pedido o producto</th>
                    <th>Por dónde</th>
                    <th>Quién</th>
                  </tr>
                </thead>
                <tbody>
                  @for (i of shown(); track i.id) {
                    <tr>
                      <td class="os-num hour" data-label="Hora">{{ hour(i.at) }}</td>
                      <td class="os-cell-main">{{ i.text }}</td>
                      <td data-label="Pedido o producto">
                        @if (i.orderId) {
                          <a [routerLink]="['/tienda', store.id, 'pedidos', i.orderId]">{{ orderCode(i.orderNumber) }}</a>
                          <span class="os-muted"> {{ i.subject }}, {{ money(i.amount ?? 0) }}</span>
                        } @else {
                          {{ i.subject }}
                        }
                      </td>
                      <td data-label="Por dónde">
                        <span class="origin"><mat-icon aria-hidden="true">{{ originIcon(i.origin) }}</mat-icon>{{ originLabel(i.origin) }}</span>
                      </td>
                      <td class="os-muted who" data-label="Quién">{{ who(i) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (d.items.length >= 500) {
              <p class="os-muted note">Se muestran los 500 registros más recientes del día.</p>
            }
          } @else {
            <os-empty icon="event_available" heading="Nada registrado este día">
              No hubo pedidos, cambios de estado ni movimientos de stock.
            </os-empty>
          }
        </div>
      } @else if (loading()) {
        <p class="os-muted">Cargando…</p>
      }
    }
  `,
  styles: `
    .lead { max-width: 70ch; margin-top: var(--os-space-1); }
    .busy { opacity: 0.6; transition: opacity 120ms; }
    .channels {
      display: flex;
      flex-wrap: wrap;
      gap: var(--os-space-2) var(--os-space-5);
      margin: var(--os-space-3) 0 var(--os-space-4);
      padding: 0;
      list-style: none;
      li { display: flex; gap: var(--os-space-2); align-items: baseline; }
    }
    .hour { white-space: nowrap; }
    .origin {
      display: inline-flex;
      align-items: center;
      gap: var(--os-space-1);
      white-space: nowrap;
      mat-icon { width: 18px; height: 18px; font-size: 18px; color: var(--os-color-text-muted); }
    }
    .who { overflow-wrap: anywhere; font-size: var(--os-text-sm); }
    .note { margin-top: var(--os-space-3); }
  `,
})
export class DayActivityPage {
  private readonly api = inject(ReportsApi);
  private readonly stores = inject(StoresService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly store = computed(() => this.stores.active());
  protected readonly day = computed(() => {
    const value = this.params().get('dia');
    return isIsoDay(value) ? value : todayInLaPaz();
  });
  protected readonly title = computed(() => periodName(this.day(), 'day'));
  protected readonly previous = computed(() => addDays(this.day(), -1));
  protected readonly next = computed(() => {
    const n = addDays(this.day(), 1);
    return n <= todayInLaPaz() ? n : null;
  });
  /** El periodo con el que se abrió Reportes, para volver a él. */
  protected readonly back = computed(() => {
    const q = this.query();
    return { periodo: q.get('periodo'), desde: q.get('desde'), hasta: q.get('hasta') };
  });

  protected readonly data = signal<DayActivityDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly origin = signal<ActionOrigin | null>(null);

  protected readonly origins = computed(() => {
    const items = this.data()?.items ?? [];
    return ACTION_ORIGINS.map((key) => ({ key, label: ACTION_ORIGIN_LABELS[key], count: items.filter((i) => i.origin === key).length })).filter(
      (o) => o.count > 0,
    );
  });
  protected readonly shown = computed(() => {
    const o = this.origin();
    const items = this.data()?.items ?? [];
    return o ? items.filter((i) => i.origin === o) : items;
  });

  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly channelLabel = (c: keyof typeof CHANNEL_LABELS) => CHANNEL_LABELS[c];
  protected readonly originLabel = (o: ActionOrigin) => ACTION_ORIGIN_LABELS[o];
  protected readonly originIcon = (o: ActionOrigin) => ORIGIN_ICONS[o];
  protected readonly orderCode = (n: number | null) => (n ? formatOrderNumber(n) : '');
  protected readonly hour = (iso: string) => time.format(new Date(iso));

  constructor() {
    effect(() => {
      const storeId = this.store()?.id;
      const day = this.day();
      if (storeId) untracked(() => void this.load(storeId, day));
    });
  }

  private async load(storeId: string, day: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = await this.api.activity(storeId, day);
      if (this.day() !== day) return;
      this.data.set(data);
      this.origin.set(null);
    } catch (error) {
      this.error.set(apiMessage(error, 'No se pudo cargar el día. Recarga la página'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Quién: la cuenta del equipo, o el cliente o el sistema si no hubo nadie del equipo. */
  protected who(i: ActivityItemDto): string {
    if (i.actorEmail) return i.actorEmail;
    if (i.origin === 'system') return 'Automático';
    return i.kind === 'order' ? 'El cliente' : '—';
  }
}
