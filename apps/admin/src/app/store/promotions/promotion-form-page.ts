import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  PROMOTION_MAX_GROUPS,
  issuesToFields,
  promotionInputSchema,
  type CategoryDto,
  type PromotionDto,
  type PromotionGroupInput,
  type PromotionRegularPriceDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { formatMoney, parseAmount } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload, type HasUnsavedChanges } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { CategoriesApi } from '../categories/categories-api';
import { suggestedName, type Piece } from './promotion-name';
import { PromotionsApi, rangeText } from './promotions-api';
import { TargetPicker } from './target-picker';

const piece = (quantity: number): Piece => ({ quantity, scope: 'selected', targets: [] });

const toGroup = (p: Piece): PromotionGroupInput => {
  const ids = (type: 'category' | 'product') => (p.scope === 'all' ? [] : p.targets.filter((t) => t.type === type).map((t) => t.id));
  return { quantity: p.quantity, scope: p.scope, productIds: ids('product'), categoryIds: ids('category') };
};

/** Crear o cambiar una promoción con preguntas, viendo al lado cuánto ahorra el cliente. */
@Component({
  selector: 'os-promotion-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI, TargetPicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './promotion-form-page.html',
  styleUrl: './promotion-form-page.scss',
})
export class PromotionFormPage implements HasUnsavedChanges {
  private readonly api = inject(PromotionsApi);
  private readonly categoriesApi = inject(CategoriesApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);

  readonly promotionId = input<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly maxPieces = PROMOTION_MAX_GROUPS;

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly promotion = signal<PromotionDto | null>(null);
  protected readonly categories = signal<CategoryDto[]>([]);
  protected readonly kind = signal<'quantity' | 'combo'>('quantity');
  protected readonly pieces = signal<Piece[]>([piece(2)]);
  protected readonly price = signal('');
  protected readonly name = signal('');
  protected readonly startsOn = signal('');
  protected readonly endsOn = signal('');
  protected readonly regular = signal<PromotionRegularPriceDto | null>(null);

  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly saving = signal(false);

  protected readonly amount = computed(() => parseAmount(this.price()));
  protected readonly suggestion = computed(() => suggestedName(this.pieces(), this.amount()));
  protected readonly finalName = computed(() => this.name().trim() || this.suggestion());
  protected readonly regularText = computed(() => {
    const r = this.regular();
    return r ? rangeText(r.from, r.to, this.money) : null;
  });
  /** Lo que ahorra el cliente según lo que elija; null hasta tener precio y productos. */
  protected readonly clientSaving = computed(() => {
    const r = this.regular();
    const price = this.amount();
    if (!price || r?.from == null || r.to === null) return null;
    const cents = (n: number) => Math.round((n - price) * 100) / 100;
    return { min: cents(r.from), max: cents(r.to) };
  });
  protected readonly savingText = computed(() => {
    const s = this.clientSaving();
    if (!s || s.max <= 0) return null;
    return s.min > 0 ? rangeText(s.min, s.max, this.money) : `Hasta ${this.money(s.max)}`;
  });

  private readonly unsaved = trackUnsaved(
    () => this.state() === 'ready',
    () => ({ kind: this.kind(), pieces: this.pieces(), price: this.price(), name: this.name(), startsOn: this.startsOn(), endsOn: this.endsOn() }),
    () => this.saving(),
  );

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const store = storeId();
      const id = this.promotionId();
      if (store) untracked(() => void this.load(store, id));
    });
    // Precio suelto de lo elegido, para el resumen.
    effect((onCleanup) => {
      const store = storeId();
      const pieces = this.pieces();
      if (!store || pieces.some((p) => p.scope === 'selected' && !p.targets.length)) return this.regular.set(null);
      let current = true;
      const timer = setTimeout(() => {
        this.api.preview(store, pieces.map(toGroup)).then((r) => current && this.regular.set(r), () => current && this.regular.set(null));
      }, 200);
      onCleanup(() => {
        current = false;
        clearTimeout(timer);
      });
    });
  }

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  protected setKind(kind: 'quantity' | 'combo'): void {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    const [first] = this.pieces();
    this.pieces.set(kind === 'quantity' ? [{ ...first, quantity: 2 }] : [{ ...first, quantity: 1 }, piece(1)]);
    this.errors.set({});
  }

  protected patch(i: number, change: Partial<Piece>): void {
    this.pieces.update((list) => list.map((p, n) => (n === i ? { ...p, ...change } : p)));
    this.clear(`groups.${i}.quantity`, `groups.${i}.productIds`);
  }

  protected addPiece(): void {
    this.pieces.update((list) => [...list, piece(1)]);
  }

  protected removePiece(i: number): void {
    this.pieces.update((list) => list.filter((_, n) => n !== i));
    this.errors.set({});
  }

  protected clear(...fields: string[]): void {
    this.message.set(null);
    this.errors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([k]) => !fields.includes(k))));
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const parsed = promotionInputSchema.safeParse({
      name: this.finalName(),
      price: this.amount() ?? undefined,
      groups: this.pieces().map(toGroup),
      startsOn: this.startsOn() || null,
      endsOn: this.endsOn() || null,
      active: this.promotion()?.active ?? true,
    });
    // Con un dato básico mal (el precio), zod no llega a mirar qué se eligió: se añade aquí
    // para que la persona vea todo lo que falta de una vez.
    const empty = Object.fromEntries(
      this.pieces().flatMap((p, i) => (p.scope === 'selected' && !p.targets.length ? [[`groups.${i}.productIds`, 'Elige al menos una categoría o un producto']] : [])),
    );
    if (!parsed.success) return this.show({ ...empty, ...issuesToFields(parsed.error.issues) });
    this.saving.set(true);
    this.errors.set({});
    this.message.set(null);
    try {
      const id = this.promotionId();
      const saved = id ? await this.api.update(store.id, id, parsed.data) : await this.api.create(store.id, parsed.data);
      this.toast.ok(id ? 'Promoción guardada.' : saved.status === 'scheduled' ? 'Promoción creada. Empieza sola en su fecha.' : 'Promoción creada. Ya se descuenta en tu tienda.');
      await this.router.navigate(['/tienda', store.id, 'promociones']);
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
    const promotion = this.promotion();
    if (!store || !promotion) return;
    const ok = await this.confirm.ask({
      title: `¿Borrar «${promotion.name}»?`,
      message: 'Deja de descontarse desde ahora. Los pedidos que ya la usaron conservan su descuento. Si solo quieres pararla un tiempo, ponla en pausa desde la lista.',
      confirmLabel: 'Borrar promoción',
      destructive: true,
    });
    if (!ok) return;
    this.saving.set(true);
    try {
      await this.api.remove(store.id, promotion.id);
      this.toast.ok('Promoción borrada.');
      await this.router.navigate(['/tienda', store.id, 'promociones']);
    } catch (error) {
      this.message.set(apiMessage(error, 'No se pudo borrar.'));
    } finally {
      this.saving.set(false);
    }
  }

  /** Cada error junto a su pregunta; el que no tenga sitio, arriba. */
  private show(fields: Record<string, string>): void {
    const placed = /^(name|price|startsOn|endsOn|groups\.\d+\.(quantity|productIds))$/;
    const lost = Object.entries(fields).filter(([k]) => !placed.test(k)).map(([, text]) => text);
    this.errors.set(fields);
    this.message.set(lost.length ? lost.join('. ') : 'Revisa los datos marcados.');
  }

  private async load(storeId: string, id: string | undefined): Promise<void> {
    this.state.set('loading');
    this.message.set(null);
    try {
      const [categories, p] = await Promise.all([this.categoriesApi.list(storeId), id ? this.api.get(storeId, id) : null]);
      this.categories.set(categories);
      if (p) {
        this.promotion.set(p);
        this.kind.set(p.groups.length > 1 ? 'combo' : 'quantity');
        this.pieces.set(
          p.groups.map((g) => ({
            quantity: g.quantity,
            scope: g.scope,
            targets: [
              ...g.categories.map((t) => ({ ...t, type: 'category' as const })),
              ...g.products.map((t) => ({ ...t, type: 'product' as const })),
            ],
          })),
        );
        this.price.set(String(p.price).replace('.', ','));
        this.name.set(p.name === this.suggestion() ? '' : p.name);
        this.startsOn.set(p.startsOn ?? '');
        this.endsOn.set(p.endsOn ?? '');
      }
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }
}
