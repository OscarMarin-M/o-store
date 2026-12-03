import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  deliveryMethodInputSchema,
  issuesToFields,
  type DeliveryMethodDto,
  type DeliveryType,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { DeliveryApi } from './delivery-api';
import { ListMemory } from '../../core/list-memory';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';

interface ZoneDraft {
  id?: string;
  name: string;
  price: string;
}

const amount = (text: string) => (text.trim() === '' ? NaN : Number(text.trim().replace(',', '.')));

@Component({
  selector: 'os-delivery-method-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-method-form-page.html',
  styleUrl: './delivery-method-form-page.scss',
})
export class DeliveryMethodFormPage {
  private readonly api = inject(DeliveryApi);
  private readonly toast = inject(ToastService);
  protected readonly lists = inject(ListMemory);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly stores = inject(StoresService);

  /** Viene de la URL al editar. */
  readonly methodId = input<string>();
  protected readonly store = computed(() => this.stores.active());

  protected readonly method = signal<DeliveryMethodDto | null>(null);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('ready');

  protected readonly name = signal('');
  protected readonly type = signal<DeliveryType>('delivery');
  protected readonly description = signal('');
  protected readonly pickupAddress = signal('');
  protected readonly price = signal('');
  protected readonly freeFrom = signal('');
  protected readonly asksCity = signal(false);
  protected readonly asksCarrier = signal(false);
  protected readonly active = signal(true);
  protected readonly useZones = signal(false);
  protected readonly zones = signal<ZoneDraft[]>([]);

  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly saving = signal(false);

  /** Cambios sin guardar: se pregunta antes de salir. */
  private readonly unsaved = trackUnsaved(
    () => this.loadState() === 'ready',
    () => ({
      name: this.name(),
      type: this.type(),
      description: this.description(),
      pickupAddress: this.pickupAddress(),
      price: this.price(),
      freeFrom: this.freeFrom(),
      asksCity: this.asksCity(),
      asksCarrier: this.asksCarrier(),
      active: this.active(),
      useZones: this.useZones(),
      zones: this.zones(),
    }),
    () => this.saving(),
  );

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const methodId = this.methodId();
      if (id) untracked(() => void this.load(id, methodId));
    });
  }

  /** Encomienda: pide departamento y empresa; el precio pasa a ser la comisión. */
  protected toggleCarrier(on: boolean): void {
    this.asksCarrier.set(on);
    if (on) {
      this.asksCity.set(true);
      this.useZones.set(false);
    }
  }

  protected setType(type: DeliveryType): void {
    this.type.set(type);
    if (!this.name() || this.name() === 'Recojo en tienda' || this.name() === 'Envío a domicilio') {
      this.name.set(type === 'pickup' ? 'Recojo en tienda' : 'Envío a domicilio');
    }
  }

  protected toggleZones(on: boolean): void {
    this.useZones.set(on);
    if (on && !this.zones().length) {
      this.zones.set([
        { name: '', price: this.price() },
        { name: '', price: '' },
      ]);
    }
  }

  protected addZone(): void {
    this.zones.update((list) => [...list, { name: '', price: '' }]);
  }

  protected removeZone(index: number): void {
    this.zones.update((list) => list.filter((_, i) => i !== index));
  }

  protected setZone(index: number, changes: Partial<ZoneDraft>): void {
    this.zones.update((list) => list.map((z, i) => (i === index ? { ...z, ...changes } : z)));
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const delivery = this.type() === 'delivery';
    const parsed = deliveryMethodInputSchema.safeParse({
      name: this.name(),
      type: this.type(),
      description: this.description(),
      pickupAddress: this.pickupAddress(),
      price: delivery && !this.useZones() ? amount(this.price() || '0') : 0,
      freeFrom: delivery && this.freeFrom().trim() ? amount(this.freeFrom()) : null,
      asksCity: delivery && this.asksCity(),
      asksCarrier: delivery && this.asksCarrier(),
      active: this.active(),
      zones: delivery && this.useZones() ? this.zones().map((z) => ({ id: z.id, name: z.name, price: amount(z.price) })) : [],
    });
    if (!parsed.success) {
      this.show(issuesToFields(parsed.error.issues));
      return;
    }
    if (delivery && this.useZones() && !parsed.data.zones.length) {
      this.show({ zones: 'Añade al menos una zona o quita las zonas' });
      return;
    }
    this.saving.set(true);
    this.errors.set({});
    this.message.set(null);
    try {
      const id = this.methodId();
      if (id) await this.api.update(store.id, id, parsed.data);
      else await this.api.create(store.id, parsed.data);
      this.toast.ok(id ? `«${parsed.data.name}» guardada.` : `«${parsed.data.name}» creada. Ya se ofrece en la tienda.`);
      await this.router.navigate(['/tienda', store.id, 'entregas']);
    } catch (error) {
      const fields = apiFields(error);
      if (Object.keys(fields).length) this.show(fields);
      else this.message.set(apiMessage(error, 'No se pudo guardar. Inténtalo de nuevo.'));
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const store = this.store();
    const method = this.method();
    if (!store || !method) return;
    const ok = await this.confirm.ask({
      title: `¿Borrar ${method.name}?`,
      message: 'Deja de ofrecerse en la tienda. Los pedidos que ya la usaron conservan su nombre y su costo. Si solo quieres pausarla, desactívala.',
      confirmLabel: 'Borrar forma de entrega',
      destructive: true,
    });
    if (!ok) return;
    try {
      await this.api.remove(store.id, method.id);
      this.toast.ok(`«${method.name}» borrada.`);
      await this.router.navigate(['/tienda', store.id, 'entregas']);
    } catch (error) {
      this.message.set(apiMessage(error, 'No se pudo borrar.'));
    }
  }

  /** Errores junto a su campo; los de zonas por fila (zones.2.price → zones.2). */
  private show(fields: Record<string, string>): void {
    const shown: Record<string, string> = {};
    for (const [key, text] of Object.entries(fields)) {
      const parts = key.split('.');
      shown[parts[0] === 'zones' && parts.length > 1 ? `zones.${parts[1]}` : parts[0]] ??= text;
    }
    this.errors.set(shown);
    this.message.set('Revisa los datos marcados.');
  }

  private async load(storeId: string, methodId: string | undefined): Promise<void> {
    this.errors.set({});
    this.message.set(null);
    if (!methodId) {
      this.method.set(null);
      this.setType('delivery');
      this.loadState.set('ready');
      return;
    }
    this.loadState.set('loading');
    try {
      const m = (await this.api.list(storeId)).find((x) => x.id === methodId);
      if (!m) throw new Error('no existe');
      this.method.set(m);
      this.name.set(m.name);
      this.type.set(m.type);
      this.description.set(m.description ?? '');
      this.pickupAddress.set(m.pickupAddress ?? '');
      this.price.set(m.price ? String(m.price) : '');
      this.freeFrom.set(m.freeFrom ? String(m.freeFrom) : '');
      this.asksCity.set(m.asksCity);
      this.asksCarrier.set(m.asksCarrier);
      this.active.set(m.active);
      this.useZones.set(m.zones.length > 0);
      this.zones.set(m.zones.map((z) => ({ id: z.id, name: z.name, price: String(z.price) })));
      this.loadState.set('ready');
    } catch {
      this.loadState.set('error');
    }
  }
}
