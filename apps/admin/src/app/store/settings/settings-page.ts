import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { CURRENCIES, updateStoreSettingsSchema, type Currency } from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { CURRENCY_LABELS } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { ProductsApi } from '../products/products-api';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';

@Component({
  selector: 'os-settings-page',
  imports: [FormsModule, MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="os-page-header">
      <h1>Ajustes</h1>
      <div class="actions">
        <button mat-flat-button class="os-primary" type="button" [disabled]="saving() || state() !== 'ready'" (click)="save()">
          <mat-icon>check</mat-icon>
          {{ saving() ? 'Guardando…' : 'Guardar ajustes' }}
        </button>
      </div>
    </header>

    @if (message(); as m) {
      <os-notice class="message" [kind]="m.kind">{{ m.text }}</os-notice>
    }

    @switch (state()) {
      @case ('loading') { <p class="os-muted">Cargando ajustes…</p> }
      @case ('error') { <os-notice kind="error">No se pudieron cargar los ajustes. Recarga la página.</os-notice> }
      @default {
        <form class="sections" (ngSubmit)="save()" novalidate>
          <os-form-section heading="Precios" icon="payments" description="Cómo se muestran los importes en la tienda.">
            <os-field
              label="Moneda de la tienda"
              span="half"
              hint="En ella se muestran los totales del carrito. Cada producto puede tener su precio en bolivianos o en dólares."
            >
              <select osControl name="currency" [ngModel]="currency()" (ngModelChange)="currency.set($event)">
                @for (c of currencies; track c) {
                  <option [value]="c">{{ labels[c] }}</option>
                }
              </select>
            </os-field>
          </os-form-section>

          <os-form-section heading="Códigos de producto" icon="qr_code_2" description="El código con el que tus clientes te piden un producto por WhatsApp o en la tienda.">
            <os-field
              label="Prefijo"
              span="third"
              suffix="-0001"
              [hint]="'Ej.: TCG o POL. Los productos nuevos se numeran ' + (prefix() || 'P') + '-0001, ' + (prefix() || 'P') + '-0002… Los que ya existen conservan su código.'"
              [error]="prefixError()"
            >
              <input osControl name="prefix" class="os-mono" maxlength="8" spellcheck="false" autocomplete="off" [ngModel]="prefix()" (ngModelChange)="prefix.set($event.toUpperCase())" />
            </os-field>
          </os-form-section>

          <os-form-section heading="Pedidos de la tienda online" icon="timer" description="Un pedido sin pagar aparta su stock. Si no se paga a tiempo, se cancela solo y el stock vuelve.">
            <label class="os-check">
              <input type="checkbox" name="expires" [ngModel]="expires()" (ngModelChange)="expires.set($event)" />
              <strong>Cancelar los pedidos que no se pagan</strong>
              <small>Los que registras tú desde el admin nunca se cancelan solos.</small>
            </label>
            @if (expires()) {
              <os-field label="Plazo para pagar" span="third" suffix="horas" hint="Ej.: 24. Entre 1 y 720." [error]="hoursError()">
                <input osControl name="hours" class="num" inputmode="numeric" autocomplete="off" [ngModel]="hours()" (ngModelChange)="hours.set($event)" />
              </os-field>
            }
          </os-form-section>
        </form>
      }
    }
  `,
  styles: `
    p { margin: 0; }
    .message { margin-bottom: var(--os-space-4); }
    .sections { display: flex; flex-direction: column; gap: var(--os-space-4); max-width: 760px; }
  `,
})
export class SettingsPage {
  private readonly api = inject(ProductsApi);
  private readonly toast = inject(ToastService);
  private readonly stores = inject(StoresService);

  protected readonly currencies = CURRENCIES;
  protected readonly labels = CURRENCY_LABELS;
  protected readonly currency = signal<Currency>('BOB');
  protected readonly prefix = signal('');
  protected readonly prefixError = signal<string | null>(null);
  protected readonly expires = signal(true);
  protected readonly hours = signal('24');
  protected readonly hoursError = signal<string | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly saving = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);

  /** Cambios sin guardar: se pregunta antes de salir. */
  private readonly unsaved = trackUnsaved(
    () => this.state() === 'ready',
    () => ({ currency: this.currency(), prefix: this.prefix(), expires: this.expires(), hours: this.hours() }),
    () => this.saving(),
  );

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.stores.active()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  protected async save(): Promise<void> {
    const id = this.stores.active()?.id;
    if (!id) return;
    const parsed = updateStoreSettingsSchema.safeParse({
      currency: this.currency(),
      productCodePrefix: this.prefix(),
      unpaidOrderHours: this.expires() ? (String(this.hours()).trim() === '' ? NaN : Number(this.hours())) : null,
    });
    if (!parsed.success) {
      const issue = (field: string) => parsed.error.issues.find((i) => i.path[0] === field)?.message ?? null;
      this.prefixError.set(issue('productCodePrefix'));
      this.hoursError.set(issue('unpaidOrderHours'));
      return;
    }
    this.prefixError.set(null);
    this.hoursError.set(null);
    this.saving.set(true);
    try {
      const s = await this.api.updateSettings(id, parsed.data);
      this.currency.set(s.currency);
      this.prefix.set(s.productCodePrefix);
      this.fillHours(s.unpaidOrderHours);
      this.message.set(null);
      this.toast.ok('Ajustes guardados.');
      this.unsaved.mark();
    } catch (error) {
      this.message.set({ kind: 'error', text: apiMessage(error, 'No se pudieron guardar los ajustes.') });
    } finally {
      this.saving.set(false);
    }
  }

  private fillHours(hours: number | null): void {
    this.expires.set(hours !== null);
    this.hours.set(String(hours ?? 24));
  }

  private async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      const s = await this.api.settings(storeId);
      this.currency.set(s.currency);
      this.prefix.set(s.productCodePrefix);
      this.fillHours(s.unpaidOrderHours);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }
}
