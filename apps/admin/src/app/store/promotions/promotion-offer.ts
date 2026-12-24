import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { promotionLabel, type PromotionQuoteDto, type PromotionQuoteInput } from '@o-stores/contracts';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { PromotionsApi } from './promotions-api';

/**
 * Promociones que le tocan a una venta del admin: dice cuánto descuentan y las pone en el
 * campo Descuento con un clic, o avisa que falta una unidad. No se aplican solas porque ahí
 * el descuento lo decide la persona.
 */
@Component({
  selector: 'os-promotion-offer',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (quote(); as q) {
      @if (q.discount && !used()) {
        <os-notice kind="info">
          Le toca {{ names() }}: {{ money(q.discount) }} menos.
          <button mat-button type="button" (click)="applied.emit(text())"><mat-icon>sell</mat-icon>Aplicar</button>
        </os-notice>
      } @else if (q.discount) {
        <p class="os-muted"><mat-icon aria-hidden="true">sell</mat-icon>Descuento de {{ names() }}.</p>
      }
      @if (q.hint) {
        <p class="os-muted"><mat-icon aria-hidden="true">sell</mat-icon>{{ q.hint }}.</p>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--os-space-2);
    }

    :host:empty {
      display: none;
    }

    p {
      display: flex;
      align-items: center;
      gap: var(--os-space-2);
      margin: 0;
      font-size: var(--os-text-sm);
    }
  `,
})
export class PromotionOffer {
  private readonly api = inject(PromotionsApi);
  private readonly stores = inject(StoresService);

  readonly items = input.required<PromotionQuoteInput['items']>();
  /** Lo que ya hay en el campo Descuento, en BOB. */
  readonly discount = input.required<number>();
  /** Texto para el campo Descuento. */
  readonly applied = output<string>();

  protected readonly quote = signal<PromotionQuoteDto | null>(null);
  protected readonly used = computed(() => this.quote()?.discount === this.discount());
  protected readonly names = computed(() => this.quote()?.applied.map((a) => `«${promotionLabel(a)}»`).join(' y ') ?? '');
  protected readonly text = computed(() => String(this.quote()?.discount ?? '').replace('.', ','));
  protected readonly money = (n: number) => formatMoney(n, 'BOB');

  constructor() {
    effect((onCleanup) => {
      const items = this.items();
      const storeId = this.stores.active()?.id;
      if (!items.length || !storeId) return this.quote.set(null);
      let current = true;
      const timer = setTimeout(() => {
        // Sin respuesta, no se ofrece nada: la venta sigue igual.
        this.api.quote(storeId, items).then((q) => current && this.quote.set(q), () => current && this.quote.set(null));
      }, 200);
      onCleanup(() => {
        current = false;
        clearTimeout(timer);
      });
    });
  }
}
