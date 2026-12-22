import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  APPAREL_MODULE,
  PURCHASE_COST_SUGGESTIONS,
  blankHasPocket,
  blankLotCost,
  blankPriceKey,
  compareSizes,
  formatPurchaseNumber,
  purchaseCosts,
  type BlankPriceMatchDto,
  type BlankPriceRowInput,
  type PurchaseInput,
  type SellableDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { debounced } from '../../core/debounced';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { OrdersApi } from '../orders/orders-api';
import { BlankPricesApi } from './blank-prices-api';
import { PurchasesApi } from './purchases-api';

/** Un producto y color con una variante por talla: una fila de la cuadrícula. */
interface GridRow {
  key: string;
  productId: string;
  name: string;
  /** Las demás opciones de la variante (el color); null si solo tiene talla. */
  label: string | null;
  garment: string;
  pocket: boolean;
  variants: Record<string, SellableDto>;
  /** Cantidad escrita en cada talla (vacía = no llegó). */
  quantities: Partial<Record<string, string>>;
}

/** Producto sin prenda lisa reconocida: cantidad y costo de compra a mano. */
interface OtherLine {
  item: SellableDto;
  quantity: string;
  baseCost: string;
}

interface Cost {
  concept: string;
  amount: string;
  perUnit: boolean;
}

/** Precios de una prenda lisa tal como se escriben. */
interface PriceText {
  unit: string;
  dozen: string;
}

interface SavedPrice {
  unit: number | null;
  dozen: number | null;
}

/** Una talla de un grupo, con lo que suma en todo el lote. */
interface SizeColumn {
  size: string;
  priceKey: string;
  units: number;
  dozens: number;
  loose: number;
  hasPrice: boolean;
  /** Costo de compra por unidad, en Bs (0 sin precio). */
  baseCost: number;
}

/** Filas con la misma prenda lisa (tipo y bolsillo): comparten tallas y precios. */
interface BlankGroup {
  key: string;
  title: string;
  garment: string;
  pocket: boolean;
  rows: GridRow[];
  sizes: SizeColumn[];
}

/** Resultado de búsqueda: un producto y color con sus tallas, o una variante suelta. */
interface Choice {
  key: string;
  name: string;
  detail: string | null;
  sizes: string[];
  stock: number;
  item: SellableDto;
  /** Con prenda y talla, se añade como fila de la cuadrícula. */
  grid: boolean;
}

/** Línea que se envía, con dónde mostrar sus errores. */
type SendLine = { item: SellableDto; quantity: number; baseCost: number } & (
  | { kind: 'cell'; row: string; size: string }
  | { kind: 'other'; index: number }
);

/** «12,50» o «12.50» → 12.5; vacío → 0; inválido → null. */
function amount(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return 0;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

/** Precio escrito: vacío → null, inválido → NaN. */
function price(text: string): number | null {
  return text.trim() ? (amount(text) ?? NaN) : null;
}

const quantity = (text: string | undefined) => (text && /^\d+$/.test(text.trim()) ? Number(text) : 0);
const priceText = (n: number | null) => (n === null ? '' : Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));
const itemKey = (s: { productId: string; variantId: string | null }) => `${s.productId}|${s.variantId ?? ''}`;
const rowKey = (productId: string, label: string | null) => `${productId}|${label ?? ''}`;

const GARMENT_LABELS: ReadonlyMap<string, string> = (() => {
  const field = APPAREL_MODULE.fields.find((f) => f.key === 'garment');
  return new Map(field && 'options' in field ? field.options.map((o) => [o.value, o.label]) : []);
})();

/** «Sudadera sin capucha, con bolsillo»; el bolsillo solo cuenta en sudaderas. */
function blankTitle(garment: string, pocket: boolean): string {
  const name = GARMENT_LABELS.get(garment) ?? garment;
  return garment === 'hoodie' || garment === 'sweatshirt' ? `${name}, ${pocket ? 'con' : 'sin'} bolsillo` : name;
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());

/**
 * Inventario › Compras › Registrar compra: un lote de productos terminados con su costo.
 * Con el módulo de ropa, las prendas se agrupan por prenda lisa (tipo y bolsillo) en una
 * cuadrícula de tallas con su precio por unidad y por docena, que se recuerda.
 */
@Component({
  selector: 'os-purchase-form-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './purchase-form-page.html',
  styleUrl: './purchase-form-page.scss',
})
export class PurchaseFormPage {
  private readonly api = inject(PurchasesApi);
  private readonly orders = inject(OrdersApi);
  private readonly blankPrices = inject(BlankPricesApi);
  private readonly stores = inject(StoresService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly hasApparel = computed(() => this.store()?.modules.includes('apparel') ?? false);
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly suggestions = PURCHASE_COST_SUGGESTIONS;

  protected readonly purchasedOn = signal(today());
  protected readonly supplier = signal('');
  protected readonly note = signal('');
  protected readonly rows = signal<GridRow[]>([]);
  protected readonly others = signal<OtherLine[]>([]);
  protected readonly costs = signal<Cost[]>([{ concept: 'Estampado', amount: '', perUnit: true }]);
  protected readonly saving = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  /** Precios guardados de prendas lisas (por clave prenda|bolsillo|talla) y los cambiados aquí. */
  private readonly saved = signal<Record<string, SavedPrice>>({});
  private readonly edits = signal<Record<string, PriceText>>({});

  protected readonly productQuery = signal('');
  protected readonly productResults = signal<Choice[] | null>(null);
  /** Productos y colores que se están trayendo con todas sus tallas. */
  protected readonly adding = signal<ReadonlySet<string>>(new Set());
  private readonly searchProducts = debounced(
    (q) => this.search(q),
    (choices) => this.productResults.set(choices),
  );

  protected readonly groups = computed<BlankGroup[]>(() => {
    const groups = new Map<string, BlankGroup>();
    for (const row of this.rows()) {
      const key = `${row.garment}|${row.pocket ? 1 : 0}`;
      let group = groups.get(key);
      if (!group) {
        group = { key, title: blankTitle(row.garment, row.pocket), garment: row.garment, pocket: row.pocket, rows: [], sizes: [] };
        groups.set(key, group);
      }
      group.rows.push(row);
    }
    for (const group of groups.values()) {
      const sizes = [...new Set(group.rows.flatMap((r) => Object.keys(r.variants)))].sort(compareSizes);
      group.sizes = sizes.map((size) => {
        // Las docenas se cuentan por talla en todo el lote, sumando productos y colores.
        const units = group.rows.reduce((n, r) => n + (r.variants[size] ? quantity(r.quantities[size]) : 0), 0);
        const priceKey = blankPriceKey(group.garment, group.pocket, size);
        const text = this.priceOf(priceKey);
        const valid = (n: number | null) => (n === null || Number.isNaN(n) ? null : n);
        const lot = blankLotCost(units, valid(price(text.unit)), valid(price(text.dozen)));
        return {
          size,
          priceKey,
          units,
          dozens: lot?.dozens ?? 0,
          loose: lot?.loose ?? units,
          hasPrice: lot !== null,
          baseCost: lot && units ? Math.round(lot.cents / units) / 100 : 0,
        };
      });
    }
    return [...groups.values()];
  });

  /** Lo que se registra: cada talla con cantidad, y los demás productos. */
  private readonly lines = computed<SendLine[]>(() => {
    const lines: SendLine[] = [];
    for (const group of this.groups()) {
      for (const row of group.rows) {
        for (const col of group.sizes) {
          const item = row.variants[col.size];
          const q = quantity(row.quantities[col.size]);
          if (item && q > 0) lines.push({ item, quantity: q, baseCost: col.baseCost, kind: 'cell', row: row.key, size: col.size });
        }
      }
    }
    this.others().forEach((l, index) =>
      lines.push({ item: l.item, quantity: quantity(l.quantity), baseCost: amount(l.baseCost) ?? 0, kind: 'other', index }),
    );
    return lines;
  });

  /** Costos ya calculados (lo inválido cuenta como 0 hasta corregirlo). */
  protected readonly breakdown = computed(() =>
    purchaseCosts(
      this.lines(),
      this.costs()
        .map((c) => ({ amount: amount(c.amount) ?? 0, perUnit: c.perUnit }))
        .filter((c) => c.amount > 0),
    ),
  );

  /** Lo pagado por las prendas antes de la manufactura. */
  protected readonly baseTotal = computed(() => this.lines().reduce((n, l) => n + Math.round(l.baseCost * 100) * l.quantity, 0) / 100);

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    effect(() => {
      const store = this.store();
      if (store && this.hasApparel()) untracked(() => void this.loadSaved(store.id));
    });
  }

  hasUnsavedChanges(): boolean {
    return (
      !this.saving() &&
      (this.rows().length > 0 ||
        this.others().length > 0 ||
        !!this.supplier().trim() ||
        this.costs().some((c) => !!c.amount.trim()) ||
        Object.keys(this.edits()).length > 0)
    );
  }

  private async loadSaved(storeId: string): Promise<void> {
    try {
      const list = await this.blankPrices.list(storeId);
      this.saved.set(Object.fromEntries(list.map((p) => [blankPriceKey(p.garment, p.pocket, p.size), { unit: p.unitPrice, dozen: p.dozenPrice }])));
    } catch {
      // Sin la tabla, los precios se escriben a mano; la consulta de cada producto trae los suyos.
    }
  }

  protected priceOf(key: string): PriceText {
    const edited = this.edits()[key];
    if (edited) return edited;
    const saved = this.saved()[key];
    return { unit: priceText(saved?.unit ?? null), dozen: priceText(saved?.dozen ?? null) };
  }

  protected setPrice(key: string, field: keyof PriceText, value: string): void {
    const current = this.priceOf(key);
    this.edits.update((e) => ({ ...e, [key]: { ...current, [field]: value } }));
    this.clearError(`price.${key}.${field}`);
  }

  protected finalCost(baseCost: number): number {
    return (Math.round(baseCost * 100) + Math.round(this.breakdown().sharedPerUnit * 100)) / 100;
  }

  protected otherFinalCost(line: OtherLine): number {
    return this.finalCost(amount(line.baseCost) ?? 0);
  }

  /** «1 docena + 3», «2 docenas». */
  protected dozensText(col: SizeColumn): string {
    const dozens = `${col.dozens} ${col.dozens === 1 ? 'docena' : 'docenas'}`;
    return col.loose ? `${dozens} + ${col.loose}` : dozens;
  }

  protected cellKey(row: string, size: string): string {
    return `cell.${row}.${size}`;
  }

  protected cellLabel(row: GridRow, size: string): string {
    return `${row.name}${row.label ? `, ${row.label}` : ''}, talla ${size}: cantidad`;
  }

  // ---- Búsqueda ----

  private async search(q: string): Promise<Choice[]> {
    const store = this.store();
    if (!store) return [];
    // Los productos bajo pedido no llevan stock: no se compran por lote.
    const rows = (await this.orders.sellable(store.id, q)).filter((r) => r.stock !== null);
    const matches = this.hasApparel() && rows.length ? await this.match(store.id, rows).catch(() => []) : [];
    const byItem = new Map(matches.map((m) => [itemKey(m), m]));
    const choices: Choice[] = [];
    const grouped = new Map<string, Choice>();
    for (const s of rows) {
      const m = byItem.get(itemKey(s));
      if (!m?.garment || !m.size) {
        choices.push({ key: itemKey(s), name: s.name, detail: s.variantLabel, sizes: [], stock: s.stock ?? 0, item: s, grid: false });
        continue;
      }
      const key = rowKey(s.productId, m.label);
      let choice = grouped.get(key);
      if (!choice) {
        choice = { key, name: s.name, detail: m.label, sizes: [], stock: 0, item: s, grid: true };
        grouped.set(key, choice);
        choices.push(choice);
      }
      choice.sizes.push(m.size.trim().toUpperCase());
      choice.stock += s.stock ?? 0;
    }
    for (const c of grouped.values()) c.sizes.sort(compareSizes);
    return choices;
  }

  private match(storeId: string, items: SellableDto[]): Promise<BlankPriceMatchDto[]> {
    return this.blankPrices.match(storeId, { items: items.map((s) => ({ productId: s.productId, variantId: s.variantId })) });
  }

  protected added(c: Choice): boolean {
    return c.grid ? this.rows().some((r) => r.key === c.key) : this.others().some((l) => itemKey(l.item) === c.key);
  }

  protected onProductQuery(value: string): void {
    this.productQuery.set(value);
    this.searchProducts(value.trim());
  }

  protected browseProducts(): void {
    if (this.productResults() === null) this.searchProducts(this.productQuery().trim());
  }

  /** Añade la fila; los resultados siguen abiertos para sumar otros colores seguidos. */
  protected async add(c: Choice): Promise<void> {
    if (this.added(c) || this.adding().has(c.key)) return;
    this.clearError('items');
    if (!c.grid) {
      this.others.update((list) => [...list, { item: c.item, quantity: '', baseCost: '' }]);
      return;
    }
    const store = this.store();
    if (!store) return;
    this.adding.update((s) => new Set(s).add(c.key));
    try {
      // La búsqueda pudo cortarse a mitad del producto: se traen todas sus tallas.
      const items = (await this.orders.sellable(store.id, '', c.item.productId)).filter((r) => r.stock !== null);
      const matches = await this.match(store.id, items);
      const byItem = new Map(items.map((s) => [itemKey(s), s]));
      const mine = matches.filter((m) => m.garment && m.size && rowKey(m.productId, m.label) === c.key);
      const first = mine[0];
      if (!first?.garment) throw new Error('sin tallas');
      const variants: Record<string, SellableDto> = {};
      for (const m of mine) {
        const item = byItem.get(itemKey(m));
        if (item && m.size) variants[m.size.trim().toUpperCase()] = item;
      }
      // Los precios que trae la consulta sirven si la tabla aún no llegó.
      this.saved.update((saved) => {
        const next = { ...saved };
        for (const m of mine) {
          const key = blankPriceKey(m.garment ?? '', m.pocket, m.size ?? '');
          if (!next[key] && (m.unitPrice !== null || m.dozenPrice !== null)) next[key] = { unit: m.unitPrice, dozen: m.dozenPrice };
        }
        return next;
      });
      const row: GridRow = {
        key: c.key,
        productId: first.productId,
        name: c.name,
        label: first.label,
        garment: first.garment,
        pocket: blankHasPocket(first.garment, first.pocket),
        variants,
        quantities: {},
      };
      this.rows.update((list) => (list.some((r) => r.key === row.key) ? list : [...list, row]));
    } catch (e) {
      this.errors.update((errors) => ({ ...errors, items: apiMessage(e, `No se pudo añadir ${c.name}. Inténtalo otra vez`) }));
    } finally {
      this.adding.update((s) => {
        const next = new Set(s);
        next.delete(c.key);
        return next;
      });
    }
  }

  // ---- Edición ----

  protected setQuantity(row: string, size: string, value: string): void {
    this.rows.update((list) => list.map((r) => (r.key === row ? { ...r, quantities: { ...r.quantities, [size]: value } } : r)));
    this.clearError(this.cellKey(row, size));
    this.clearError(`row.${row}`);
  }

  protected removeRow(row: string): void {
    this.rows.update((list) => list.filter((r) => r.key !== row));
    this.errors.set({});
  }

  protected setOther(i: number, field: 'quantity' | 'baseCost', value: string): void {
    this.others.update((list) => list.map((l, j) => (j === i ? { ...l, [field]: value } : l)));
    this.clearError(`other.${i}.${field}`);
  }

  protected removeOther(i: number): void {
    this.others.update((list) => list.filter((_, j) => j !== i));
    this.errors.set({});
  }

  protected setCost(i: number, change: Partial<Cost>): void {
    this.costs.update((list) => list.map((c, j) => (j === i ? { ...c, ...change } : c)));
    for (const field of Object.keys(change)) this.clearError(`costs.${i}.${field}`);
  }

  protected addCost(): void {
    this.costs.update((list) => [...list, { concept: '', amount: '', perUnit: true }]);
  }

  protected removeCost(i: number): void {
    this.costs.update((list) => list.filter((_, j) => j !== i));
    this.errors.set({});
  }

  protected clearError(field: string): void {
    if (this.errors()[field] || this.errors()['form']) {
      this.errors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([k]) => k !== field && k !== 'form')));
    }
  }

  // ---- Guardar ----

  private validate(costs: Cost[]): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.purchasedOn()) errors['purchasedOn'] = 'Elige la fecha';
    for (const group of this.groups()) {
      for (const row of group.rows) {
        for (const size of Object.keys(row.variants)) {
          const text = (row.quantities[size] ?? '').trim();
          if (text && !/^\d+$/.test(text)) errors[this.cellKey(row.key, size)] = 'Solo enteros';
        }
        if (!Object.keys(row.variants).some((size) => quantity(row.quantities[size]) > 0)) {
          errors[`row.${row.key}`] = 'Escribe cuántas llegaron de alguna talla, o quita la fila';
        }
      }
      for (const col of group.sizes) {
        const text = this.priceOf(col.priceKey);
        if (Number.isNaN(price(text.unit))) errors[`price.${col.priceKey}.unit`] = 'Ej.: 20 o 17,50';
        if (Number.isNaN(price(text.dozen))) errors[`price.${col.priceKey}.dozen`] = 'Ej.: 210';
      }
    }
    this.others().forEach((l, i) => {
      if (quantity(l.quantity) < 1) errors[`other.${i}.quantity`] = 'Al menos 1';
      if (amount(l.baseCost) === null) errors[`other.${i}.baseCost`] = 'Ej.: 45 o 45,50';
    });
    if (!this.rows().length && !this.others().length) errors['items'] = 'Añade al menos un producto';
    costs.forEach((c) => {
      const i = this.costs().indexOf(c);
      if (!c.concept.trim()) errors[`costs.${i}.concept`] = 'Escribe qué es';
      const n = amount(c.amount);
      if (n === null || n <= 0) errors[`costs.${i}.amount`] = 'Ej.: 15 o 12,50';
    });
    return errors;
  }

  /** Precios de prendas lisas cambiados en esta compra (sin ninguno, se borra el guardado). */
  private changedPrices(): BlankPriceRowInput[] {
    const rows: BlankPriceRowInput[] = [];
    for (const group of this.groups()) {
      for (const col of group.sizes) {
        const edited = this.edits()[col.priceKey];
        if (!edited) continue;
        const unit = price(edited.unit);
        const dozen = price(edited.dozen);
        const saved = this.saved()[col.priceKey];
        if (unit === (saved?.unit ?? null) && dozen === (saved?.dozen ?? null)) continue;
        rows.push({ garment: group.garment, pocket: group.pocket, size: col.size, unitPrice: unit, dozenPrice: dozen });
      }
    }
    return rows;
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    // Un costo sin monto se ignora (p. ej. el «Estampado» propuesto, si no hubo).
    const costs = this.costs().filter((c) => c.amount.trim());
    const errors = this.validate(costs);
    if (Object.keys(errors).length) {
      this.errors.set({ ...errors, form: 'Revisa los campos marcados' });
      return;
    }
    const lines = this.lines();
    const input: PurchaseInput = {
      purchasedOn: this.purchasedOn(),
      supplier: this.supplier().trim() || null,
      note: this.note().trim() || null,
      items: lines.map((l) => ({ productId: l.item.productId, variantId: l.item.variantId, quantity: l.quantity, baseCost: l.baseCost })),
      costs: costs.map((c) => ({ concept: c.concept.trim(), amount: amount(c.amount) ?? 0, perUnit: c.perUnit })),
    };
    this.saving.set(true);
    try {
      const saved = await this.api.create(store.id, input);
      this.toast.ok(`Compra ${formatPurchaseNumber(saved.number)} registrada: ${saved.units} unidades sumadas al stock`, {
        label: 'Ver compra',
        commands: ['/tienda', store.id, 'inventario', 'compras', saved.id],
      });
      const prices = this.changedPrices();
      if (prices.length) {
        try {
          await this.blankPrices.upsert(store.id, { rows: prices });
        } catch (e) {
          this.toast.error(`Los precios de prendas lisas no se guardaron: ${apiMessage(e, 'inténtalo en la próxima compra')}`);
        }
      }
      await this.router.navigate(['/tienda', store.id, 'inventario', 'compras']);
    } catch (e) {
      this.errors.set({ ...this.mapApiErrors(apiFields(e), lines, costs), form: apiMessage(e, 'No se pudo registrar la compra. Inténtalo otra vez') });
      this.saving.set(false);
    }
  }

  /** Lleva cada error de la API a su celda, línea o costo en pantalla. */
  private mapApiErrors(fields: Record<string, string>, lines: SendLine[], costs: Cost[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) {
      const item = /^items\.(\d+)\.(.+)$/.exec(k);
      const line = item ? lines[Number(item[1])] : undefined;
      if (item && line) {
        if (line.kind === 'other') out[`other.${line.index}.${item[2]}`] = v;
        else out[item[2] === 'quantity' ? this.cellKey(line.row, line.size) : `row.${line.row}`] = v;
        continue;
      }
      // Los costos vacíos no se enviaron: los índices de costs.N se refieren a `costs`.
      const cost = /^costs\.(\d+)\.(.+)$/.exec(k);
      out[cost ? `costs.${this.costs().indexOf(costs[Number(cost[1])])}.${cost[2]}` : k] = v;
    }
    return out;
  }
}
