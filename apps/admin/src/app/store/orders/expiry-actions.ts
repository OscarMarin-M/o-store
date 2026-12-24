import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { HOLD_HOURS, formatOrderNumber, paymentReminder, whatsappLink, type OrderDto } from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { formatDateTime } from '../../core/dates';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from './orders-api';

export type ExpiringOrder = Pick<OrderDto, 'id' | 'number' | 'customerName' | 'customerPhone' | 'total' | 'expiresAt' | 'remindedAt'>;

/** «2 h 10 min», «40 min» o «1 día 3 h» desde ahora; «unos minutos» si ya venció y falta la tarea que lo cancela. */
export function timeLeft(iso: string, now: number): string {
  const minutes = Math.floor((Date.parse(iso) - now) / 60_000);
  if (minutes < 1) return 'unos minutos';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} ${days === 1 ? 'día' : 'días'}${hours ? ` ${hours} h` : ''}`;
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/**
 * Lo que se puede hacer con un pedido que se cancela solo si no se paga: recordarlo por
 * WhatsApp (se abre con el mensaje escrito y queda anotado) o darle más tiempo.
 */
@Component({
  selector: 'os-expiry-actions',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (link(); as href) {
      <a mat-button [href]="href" target="_blank" rel="noopener" [attr.aria-label]="'Recordar el pago del pedido ' + number() + ' por WhatsApp'" (click)="remind()">
        <mat-icon>chat</mat-icon>{{ order().remindedAt ? 'Volver a escribirle' : 'Recordar por WhatsApp' }}
      </a>
    }
    <button mat-button type="button" [disabled]="busy()" [attr.aria-label]="'Dar ' + hours + ' horas más al pedido ' + number()" (click)="extend()">
      <mat-icon>more_time</mat-icon>Dar {{ hours }} h más
    </button>
    @if (order().remindedAt; as at) {
      <span class="os-muted reminded">Le escribiste el {{ when(at) }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 var(--os-space-2);
    }
    .reminded {
      flex-basis: 100%;
      padding-inline-start: var(--os-space-3);
      font-size: var(--os-text-sm);
    }
  `,
})
export class ExpiryActions {
  private readonly api = inject(OrdersApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);

  readonly order = input.required<ExpiringOrder>();
  /** El pedido tal como quedó en la API. */
  readonly changed = output<OrderDto>();

  protected readonly hours = HOLD_HOURS;
  protected readonly when = formatDateTime;
  protected readonly busy = signal(false);
  protected readonly number = computed(() => formatOrderNumber(this.order().number));
  protected readonly link = computed(() => {
    const o = this.order();
    const store = this.stores.active();
    if (!store || !o.expiresAt) return null;
    return whatsappLink(o.customerPhone, paymentReminder({ ...o, expiresAt: o.expiresAt }, store.name));
  });

  /** El enlace abre WhatsApp por su cuenta; aquí solo se anota. */
  protected remind(): Promise<void> {
    return this.run((store, id) => this.api.markReminded(store, id), null);
  }

  protected extend(): Promise<void> {
    return this.run((store, id) => this.api.extendHold(store, id), `El pedido ${this.number()} tiene ${HOLD_HOURS} horas más para pagarse.`);
  }

  private async run(act: (storeId: string, orderId: string) => Promise<OrderDto>, done: string | null): Promise<void> {
    const store = this.stores.active();
    if (!store || this.busy()) return;
    this.busy.set(true);
    try {
      this.changed.emit(await act(store.id, this.order().id));
      if (done) this.toast.ok(done);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo guardar. Recarga la página para ver cómo quedó el pedido.'));
    } finally {
      this.busy.set(false);
    }
  }
}
