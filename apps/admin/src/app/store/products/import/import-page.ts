import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { IMPORT_BATCH, type ImportProductInput, type ImportResultDto } from '@o-stores/contracts';
import { apiMessage } from '../../../core/api-error';
import { formatMoney } from '../../../core/money';
import { StoresService } from '../../../core/stores.service';
import { OS_UI } from '../../../ui/ui';
import { ProductsApi } from '../products-api';
import { ImportTableError, TEMPLATE, readImportTable, type ImportIssue, type ParsedImport } from './import-table';
import { SheetError, readSheetFile, readText, type Sheet } from './sheet-file';
import { writeXlsx } from './sheet-write';

/** Cuántos se enseñan de entrada; con 500 productos la página se haría eterna. */
const PREVIEW = 25;

interface PreviewRow {
  row: number;
  name: string;
  category: string;
  price: string;
  variants: number;
  stock: number | null;
  exists: boolean;
  /** «Ya está en tu tienda (POL-0012)». */
  note: string | null;
}

interface Done {
  created: number;
  existing: number;
  issues: number;
  published: boolean;
}

/**
 * Productos › Importar: elegir la hoja, revisar lo que se entendió y guardarlo.
 * Nada se guarda hasta pulsar «Importar», y repetirlo no duplica productos.
 */
@Component({
  selector: 'os-import-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-page.html',
  styleUrl: './import-page.scss',
  host: { '(window:paste)': 'onPaste($event)' },
})
export class ImportPage {
  private readonly api = inject(ProductsApi);
  private readonly stores = inject(StoresService);
  protected readonly store = computed(() => this.stores.active());

  protected readonly dragging = signal(false);
  protected readonly source = signal('');
  protected readonly error = signal('');
  protected readonly parsed = signal<ParsedImport | null>(null);
  /** Lo que respondió la API al revisar, por fila. */
  private readonly checked = signal(new Map<number, ImportResultDto>());
  protected readonly newCategories = signal<string[]>([]);
  protected readonly publish = signal(false);
  protected readonly busy = signal<'' | 'reading' | 'importing'>('');
  protected readonly progress = signal(0);
  /** Guardados de este archivo, sumando los intentos si se cortó la conexión. */
  private readonly created = signal(0);
  protected readonly done = signal<Done | null>(null);
  protected readonly allRows = signal(false);
  protected readonly allIssues = signal(false);
  /** Cada archivo elegido invalida lo que estuviera leyéndose del anterior. */
  private reading = 0;

  /** Problemas del archivo y de la tienda, juntos y por fila. */
  protected readonly issues = computed<ImportIssue[]>(() => {
    const server = [...this.checked().values()].filter((r) => r.status === 'error');
    return [...(this.parsed()?.issues ?? []), ...server.map((r) => ({ row: r.row, name: r.name, message: r.message ?? 'No se puede importar' }))].sort(
      (a, b) => a.row - b.row,
    );
  });
  protected readonly shownIssues = computed(() => (this.allIssues() ? this.issues() : this.issues().slice(0, PREVIEW)));
  private readonly status = (p: ImportProductInput) => this.checked().get(p.row)?.status;
  /** Lo que se va a guardar. */
  protected readonly ready = computed(() => (this.parsed()?.products ?? []).filter((p) => this.status(p) === 'ready'));
  protected readonly existing = computed(() => (this.parsed()?.products ?? []).filter((p) => this.status(p) === 'exists').length);
  protected readonly preview = computed<PreviewRow[]>(() =>
    (this.parsed()?.products ?? []).filter((p) => this.status(p) !== 'error').map((p) => this.toRow(p)),
  );
  protected readonly shownRows = computed(() => (this.allRows() ? this.preview() : this.preview().slice(0, PREVIEW)));
  protected readonly variants = computed(() => this.ready().reduce((n, p) => n + p.product.variants.length, 0));
  protected readonly units = computed(() => this.ready().reduce((n, p) => n + units(p), 0));

  protected readonly saveLabel = computed(() => {
    const n = this.ready().length;
    if (this.busy() === 'importing') return `Importando ${this.progress()} de ${n}…`;
    return n === 1 ? 'Importar 1 producto' : `Importar ${n} productos`;
  });

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Vaciarlo permite volver a elegir el mismo archivo ya corregido.
    input.value = '';
    if (file) void this.open(file.name, () => readSheetFile(file));
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files[0];
    if (file) void this.open(file.name, () => readSheetFile(file));
  }

  protected onPaste(event: ClipboardEvent): void {
    if (this.busy() || this.done()) return;
    const file = event.clipboardData?.files[0];
    const text = event.clipboardData?.getData('text/plain') ?? '';
    // Excel copia también una imagen de las celdas: si hay texto con columnas, manda el texto.
    if (text.includes('\t')) void this.open('Lo que pegaste', async () => readText(text));
    else if (file && !file.type.startsWith('image/')) void this.open(file.name, () => readSheetFile(file));
    else if (text.trim()) this.error.set('Copia las celdas con su primera fila (Nombre, Precio…) y pégalas aquí.');
  }

  protected downloadTemplate(): void {
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = URL.createObjectURL(new Blob([writeXlsx('Productos', TEMPLATE.rows, TEMPLATE.widths) as BlobPart], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'plantilla-productos.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private async open(name: string, read: () => Promise<Sheet>): Promise<void> {
    const storeId = this.store()?.id;
    if (!storeId || this.busy() === 'importing') return;
    const turn = ++this.reading;
    this.reset();
    this.source.set(name);
    this.busy.set('reading');
    try {
      const [sheet, settings] = await Promise.all([read(), this.api.settings(storeId)]);
      const parsed = readImportTable(sheet, { currency: settings.currency, status: 'draft' });
      const checked = new Map<number, ImportResultDto>();
      const categories = new Set<string>();
      for (const products of batches(parsed.products)) {
        const r = await this.api.import(storeId, { dryRun: true, products });
        r.results.forEach((x) => checked.set(x.row, x));
        r.newCategories.forEach((c) => categories.add(c));
        if (turn !== this.reading) return;
      }
      if (turn !== this.reading) return;
      this.checked.set(checked);
      this.newCategories.set([...categories]);
      this.parsed.set(parsed);
    } catch (e) {
      if (turn !== this.reading) return;
      this.error.set(e instanceof SheetError || e instanceof ImportTableError ? e.message : apiMessage(e, 'No se pudo revisar el archivo. Inténtalo de nuevo.'));
    } finally {
      if (turn === this.reading) this.busy.set('');
    }
  }

  protected async save(): Promise<void> {
    const storeId = this.store()?.id;
    const ready = this.ready();
    if (!storeId || !ready.length || this.busy()) return;
    const status = this.publish() ? 'active' : 'draft';
    this.busy.set('importing');
    this.error.set('');
    this.progress.set(0);
    const checked = new Map(this.checked());
    try {
      for (const lot of batches(ready)) {
        const products = lot.map((p) => ({ ...p, product: { ...p.product, status } as ImportProductInput['product'] }));
        const { results } = await this.api.import(storeId, { dryRun: false, products });
        for (const r of results) {
          if (r.status === 'created') this.created.update((n) => n + 1);
          checked.set(r.row, r.status === 'created' ? { ...r, status: 'exists', message: 'Importado' } : r);
        }
        this.progress.update((n) => n + lot.length);
      }
      this.checked.set(checked);
      const created = this.created();
      this.done.set({ created, existing: this.existing() - created, issues: this.issues().length, published: this.publish() });
    } catch (e) {
      this.checked.set(checked);
      const created = this.created();
      const saved = created ? `Se guardaron ${created} y se cortó. ` : '';
      this.error.set(`${saved}${apiMessage(e, 'No se pudo importar. Revisa tu conexión.')} Pulsa Importar otra vez para seguir: nada se repite.`);
    } finally {
      this.busy.set('');
    }
  }

  protected again(): void {
    this.reset();
    this.source.set('');
  }

  private reset(): void {
    this.error.set('');
    this.parsed.set(null);
    this.checked.set(new Map());
    this.newCategories.set([]);
    this.done.set(null);
    this.allRows.set(false);
    this.allIssues.set(false);
    this.progress.set(0);
    this.created.set(0);
  }

  private toRow(p: ImportProductInput): PreviewRow {
    const { product } = p;
    const prices = product.variants.length ? product.variants.map((v) => v.price ?? product.price) : [product.price];
    const [low, high] = [Math.min(...prices), Math.max(...prices)];
    const money = (n: number) => formatMoney(n, product.priceCurrency);
    const result = this.checked().get(p.row);
    return {
      row: p.row,
      name: product.name,
      category: p.category.join(' › '),
      price: low === high ? money(low) : `${money(low)} a ${money(high)}`,
      variants: product.variants.length,
      stock: product.madeToOrder ? null : units(p),
      exists: result?.status === 'exists',
      note: result?.message ?? null,
    };
  }
}

const units = (p: ImportProductInput) => (p.product.variants.length ? p.product.variants.reduce((n, v) => n + v.stock, 0) : p.product.stock);

function batches<T>(items: T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / IMPORT_BATCH) }, (_, i) => items.slice(i * IMPORT_BATCH, (i + 1) * IMPORT_BATCH));
}
