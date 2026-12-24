import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import type { PromotionDto } from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { formatDay } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { PROMOTION_STATUS_LABELS, PROMOTION_STATUS_TONES, PromotionsApi, rangeText } from './promotions-api';

/** Promociones que se descuentan solas en la tienda: por cantidad y combos. */
@Component({
  selector: 'os-promotions-page',
  imports: [MatButtonModule, MatSlideToggleModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './promotions-page.html',
  styles: `
    .intro {
      max-width: 70ch;
      margin: 0 0 var(--os-space-4);
    }

    .name {
      display: block;
      width: fit-content;
      font-weight: 600;
    }

    .nowrap {
      white-space: nowrap;
    }
  `,
})
export class PromotionsPage {
  private readonly api = inject(PromotionsApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);

  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly labels = PROMOTION_STATUS_LABELS;
  protected readonly tones = PROMOTION_STATUS_TONES;
  protected readonly promotions = signal<PromotionDto[]>([]);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly busy = signal(false);

  constructor() {
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  /** «2 de Poleras», «1 de Poleras + 1 de Nube». */
  protected contents(p: PromotionDto): string {
    return p.groups
      .map((g) => {
        const names = [...g.categories, ...g.products].map((t) => t.name);
        const text = g.scope === 'all' ? 'cualquier producto' : names.length > 3 ? `${names.slice(0, 2).join(', ')} y ${names.length - 2} más` : names.join(', ') || 'nada elegido';
        return `${g.quantity} de ${text}`;
      })
      .join(' + ');
  }

  protected regular(p: PromotionDto): string {
    const range = rangeText(p.regular.from, p.regular.to, this.money);
    return range ? `Suelto: ${range}` : 'Ningún producto publicado entra';
  }

  protected dates(p: PromotionDto): string {
    const day = (d: string) => formatDay(`${d}T12:00:00Z`);
    if (p.startsOn && p.endsOn) return `Del ${day(p.startsOn)} al ${day(p.endsOn)}`;
    if (p.startsOn) return `Desde el ${day(p.startsOn)}`;
    return p.endsOn ? `Hasta el ${day(p.endsOn)}` : 'Sin fecha de fin';
  }

  protected uses(p: PromotionDto): string {
    if (!p.uses.orders) return 'Todavía ninguno';
    return `${p.uses.orders} ${p.uses.orders === 1 ? 'pedido' : 'pedidos'}, −${this.money(p.uses.saving)}`;
  }

  protected async setActive(p: PromotionDto, active: boolean): Promise<void> {
    const store = this.store();
    if (!store || this.busy()) return;
    this.busy.set(true);
    try {
      const saved = await this.api.setActive(store.id, p.id, active);
      this.promotions.update((list) => list.map((x) => (x.id === p.id ? saved : x)));
      this.toast.ok(active ? `«${p.name}» activada.` : `«${p.name}» en pausa: ya no se descuenta.`);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo cambiar la promoción.'));
      await this.load(store.id);
    } finally {
      this.busy.set(false);
    }
  }

  protected async load(storeId: string): Promise<void> {
    this.status.set('loading');
    try {
      this.promotions.set(await this.api.list(storeId));
      this.status.set('ready');
    } catch {
      this.status.set('error');
    }
  }
}
