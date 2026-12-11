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
  APPAREL_MODULE,
  SIZE_GUIDE_MAX_MEASURES,
  SIZE_GUIDE_MAX_ROWS,
  issuesToFields,
  sizeGuideInputSchema,
  type SizeGuideDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { StoresService } from '../../core/stores.service';
import { OS_UI } from '../../ui/ui';
import { SizeGuidesApi } from './size-guides-api';
import { ListMemory } from '../../core/list-memory';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';

interface RowDraft {
  size: string;
  /** Tal como se escriben ('52', '52,5'), en el orden de las medidas. */
  values: string[];
}

/** Una guía nueva empieza con las tallas habituales del módulo y dos medidas. */
const DEFAULT_SIZES = APPAREL_MODULE.optionPresets.find((p) => p.name === 'Talla')?.values ?? [];
const DEFAULT_MEASURES = ['Ancho de pecho', 'Largo'];
/** Para proponer la siguiente talla al añadir una fila. */
const SIZE_SEQUENCE = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];

@Component({
  selector: 'os-size-guide-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './size-guide-form-page.html',
  styleUrl: './size-guide-form-page.scss',
})
export class SizeGuideFormPage {
  private readonly api = inject(SizeGuidesApi);
  private readonly toast = inject(ToastService);
  protected readonly lists = inject(ListMemory);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly stores = inject(StoresService);

  /** Viene de la URL; vacío en "Nueva guía". */
  readonly guideId = input<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly maxRows = SIZE_GUIDE_MAX_ROWS;
  protected readonly maxMeasures = SIZE_GUIDE_MAX_MEASURES;

  protected readonly guide = signal<SizeGuideDto | null>(null);
  protected readonly loadState = signal<'loading' | 'ready' | 'error'>('ready');

  protected readonly name = signal('');
  protected readonly measures = signal<string[]>([]);
  protected readonly rows = signal<RowDraft[]>([]);
  protected readonly note = signal('');

  /** Errores por ruta completa: name, measures.1, rows.2.size, rows.0.values.1… */
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly saving = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);

  protected readonly isNew = computed(() => !this.guideId());

  /** Primer error de la tabla, dicho con la talla o la medida a la que se refiere. */
  protected readonly tableError = computed(() => {
    const entry = Object.entries(this.errors()).find(([k]) => k.startsWith('measures') || k.startsWith('rows'));
    if (!entry) return null;
    const [key, message] = entry;
    const [kind, index] = key.split('.');
    if (index === undefined) return message;
    const i = Number(index);
    if (kind === 'measures') return `Medida ${this.measures()[i] || i + 1}: ${message}`;
    return `Talla ${this.rows()[i]?.size || i + 1}: ${message}`;
  });

  /** Cambios sin guardar: se pregunta antes de salir. */
  private readonly unsaved = trackUnsaved(
    () => this.loadState() === 'ready',
    () => this.buildInput(),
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
      const guideId = this.guideId();
      if (id) untracked(() => void this.load(id, guideId));
    });
  }

  protected invalid(key: string): boolean {
    return !!this.errors()[key];
  }

  // ---- Tabla ----

  protected addRow(): void {
    if (this.rows().length >= SIZE_GUIDE_MAX_ROWS) return;
    const used = new Set(this.rows().map((r) => r.size.toUpperCase()));
    const rows = this.rows();
    const last = rows[rows.length - 1]?.size.toUpperCase() ?? '';
    const next = SIZE_SEQUENCE.slice(SIZE_SEQUENCE.indexOf(last) + 1).find((s) => !used.has(s)) ?? '';
    this.rows.update((rows) => [...rows, { size: next, values: this.measures().map(() => '') }]);
  }

  protected removeRow(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }

  protected addMeasure(): void {
    if (this.measures().length >= SIZE_GUIDE_MAX_MEASURES) return;
    this.measures.update((m) => [...m, '']);
    this.rows.update((rows) => rows.map((r) => ({ ...r, values: [...r.values, ''] })));
  }

  protected removeMeasure(index: number): void {
    this.measures.update((m) => m.filter((_, i) => i !== index));
    this.rows.update((rows) => rows.map((r) => ({ ...r, values: r.values.filter((_, i) => i !== index) })));
  }

  protected setMeasure(index: number, value: string): void {
    this.measures.update((m) => m.map((v, i) => (i === index ? value : v)));
  }

  protected setSize(index: number, size: string): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, size } : r)));
  }

  protected setValue(row: number, measure: number, value: string): void {
    this.rows.update((rows) =>
      rows.map((r, i) => (i === row ? { ...r, values: r.values.map((v, j) => (j === measure ? value : v)) } : r)),
    );
  }

  // ---- Guardar y borrar ----

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const parsed = sizeGuideInputSchema.safeParse(this.buildInput());
    if (!parsed.success) {
      this.showErrors(issuesToFields(parsed.error.issues));
      return;
    }
    this.errors.set({});
    this.message.set(null);
    this.saving.set(true);
    try {
      const saved = this.isNew()
        ? await this.api.create(store.id, parsed.data)
        : await this.api.update(store.id, this.guideId() as string, parsed.data);
      this.fill(saved);
      this.message.set(null);
      this.toast.ok(`Guía «${saved.name}» guardada.`, { label: 'Ver guía', commands: ['/tienda', store.id, 'guias-de-tallas', saved.id] });
      this.unsaved.mark();
      await this.router.navigate(['/tienda', store.id, 'guias-de-tallas']);
    } catch (error) {
      const fields = apiFields(error);
      if (Object.keys(fields).length) this.showErrors(fields);
      else this.message.set({ kind: 'error', text: apiMessage(error, 'No se pudo guardar la guía. Inténtalo de nuevo.') });
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const store = this.store();
    const guide = this.guide();
    if (!store || !guide) return;
    const uses = guide.productCount;
    const ok = await this.confirm.ask({
      title: `¿Borrar la guía ${guide.name}?`,
      message: uses
        ? `${uses === 1 ? 'Un producto la usa y se quedará' : `${uses} productos la usan y se quedarán`} sin guía de tallas.`
        : 'Ningún producto la usa.',
      confirmLabel: 'Borrar guía',
      destructive: true,
    });
    if (!ok) return;
    try {
      await this.api.remove(store.id, guide.id);
      this.toast.ok(`Guía «${guide.name}» borrada.`);
      await this.router.navigate(['/tienda', store.id, 'guias-de-tallas']);
    } catch (error) {
      this.message.set({ kind: 'error', text: apiMessage(error, 'No se pudo borrar la guía.') });
    }
  }

  // ---- Interno ----

  /** Cada error junto a lo suyo: nombre y nota en su campo, la tabla debajo de la tabla. */
  private showErrors(fields: Record<string, string>): void {
    this.errors.set(fields);
    const loose = Object.entries(fields).find(
      ([k]) => !['name', 'note'].includes(k) && !k.startsWith('measures') && !k.startsWith('rows'),
    );
    this.message.set({ kind: 'error', text: loose ? `${loose[1]}.` : 'Revisa los datos marcados.' });
  }

  private async load(storeId: string, guideId: string | undefined): Promise<void> {
    this.message.set(null);
    this.errors.set({});
    if (!guideId) {
      this.guide.set(null);
      this.name.set('');
      this.note.set('');
      this.measures.set([...DEFAULT_MEASURES]);
      this.rows.set(DEFAULT_SIZES.map((size) => ({ size, values: DEFAULT_MEASURES.map(() => '') })));
      this.loadState.set('ready');
      return;
    }
    this.loadState.set('loading');
    try {
      this.fill(await this.api.get(storeId, guideId));
      this.loadState.set('ready');
    } catch {
      this.loadState.set('error');
    }
  }

  private fill(g: SizeGuideDto): void {
    this.guide.set(g);
    this.name.set(g.name);
    this.note.set(g.note ?? '');
    this.measures.set([...g.measures]);
    this.rows.set(g.rows.map((r) => ({ size: r.size, values: r.values.map((v) => (v === null ? '' : String(v))) })));
  }

  private buildInput() {
    const number = (v: string) => (v.trim() === '' ? null : Number(v.trim().replace(',', '.')));
    return {
      name: this.name(),
      measures: this.measures(),
      rows: this.rows().map((r) => ({ size: r.size, values: r.values.map(number) })),
      note: this.note().trim() || null,
    };
  }
}
