import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  APPAREL_COST_SUGGESTIONS,
  APPAREL_MODULE,
  BLANK_MIXED_SIZE,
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

/** Un diseño y color con una variante por talla: una fila de «¿Qué llegó?». */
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

/** Una talla de una prenda lisa, con lo que suma en todo el lote. */
interface SizeColumn {
  size: string;
  priceKey: string;
  units: number;
  dozens: number;
  loose: number;
  hasPrice: boolean;
  /** Lo que se paga por todas las de esa talla, en Bs. */
  total: number;
  /** Costo de compra por unidad, en Bs (0 sin precio). */
  baseCost: number;
}

/** Docena surtida: las docenas se cuentan con todas las tallas de la prenda juntas. */
interface MixedCharge {
  priceKey: string;
  units: number;
  dozens: number;
  loose: number;
  hasPrice: boolean;
  /** Lo que se paga, en centavos exactos. */
  cents: number;
  baseCost: number;
}

/** Filas con la misma prenda lisa (tipo y bolsillo): comparten tallas y precios. */
interface BlankGroup {
  key: string;
  title: string;
  garment: string;
  pocket: boolean;
  /** Diseños que la usan: «Calcifer, Gon full power». */
  designs: string;
  sizes: SizeColumn[];
  /** Tallas que llegaron (las que piden precio). */
  bought: SizeColumn[];
  /** «S 20, M 20, L 20». */
  bySize: string;
  /** «S–L»: de la primera a la última talla que llegó. */
  sizeRange: string;
  units: number;
  mixed: MixedCharge;
  total: number;
}

/**
 * Cómo cobró el proveedor las prendas lisas: cada talla con su precio (por unidad y por
 * docena), docena surtida (un precio por docena mezclando tallas) o un monto por todas.
 */
export type BlankMode = 'size' | 'mixed' | 'total';
const BLANK_MODES: readonly BlankMode[] = ['size', 'mixed', 'total'];

/** Lo que se recuerda de la última compra (en este navegador). */
interface PurchaseDefaults {
  costs: Cost[];
  blankMode: BlankMode;
}

/** Resultado de búsqueda: un diseño y color con sus tallas, o una variante suelta. */
interface Choice {
  key: string;
  name: string;
  detail: string | null;
  sizes: string[];
  stock: number;
  item: SellableDto;
  /** Con prenda y talla, se añade como fila de tallas. */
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

const valid = (n: number | null) => (n === null || Number.isNaN(n) ? null : n);
const quantity = (text: string | undefined) => (text && /^\d+$/.test(text.trim()) ? Number(text) : 0);
const priceText = (n: number | null) => (n === null ? '' : Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));
const itemKey = (s: { productId: string; variantId: string | null }) => `${s.productId}|${s.variantId ?? ''}`;
const rowKey = (productId: string, label: string | null) => `${productId}|${label ?? ''}`;
const groupKey = (garment: string, pocket: boolean) => `${garment}|${pocket ? 1 : 0}`;
const cents = (bs: number) => Math.round(bs * 100);

const GARMENT_LABELS: ReadonlyMap<string, string> = (() => {
  const field = APPAREL_MODULE.fields.find((f) => f.key === 'garment');
  return new Map(field && 'options' in field ? field.options.map((o) => [o.value, o.label]) : []);
})();

/** «Sudadera sin capucha, con bolsillo»; el bolsillo solo cuenta en sudaderas. */
function blankTitle(garment: string, pocket: boolean): string {
  const name = GARMENT_LABELS.get(garment) ?? garment;
  return garment === 'hoodie' || garment === 'sweatshirt' ? `${name}, ${pocket ? 'con' : 'sin'} bolsillo` : name;
}

/** Un pago de transporte o de film por metro suele ser uno para todo el lote; lo demás, por prenda. */
const isLotCost = (concept: string) => /transporte|env[ií]o|flete|pasaje|courier|metro|film/i.test(concept);

/** Ejemplo de monto según lo que se pagó (estampado DTF de un emblema pequeño, planchado…). */
export function costPlaceholder(concept: string): string {
  const c = concept.toLowerCase();
  if (c.includes('estampado') || c.includes('dtf')) return 'Ej.: 6';
  if (c.includes('planchado')) return 'Ej.: 5';
  if (c.includes('bordado')) return 'Ej.: 15';
  if (isLotCost(concept)) return 'Ej.: 30';
  return 'Ej.: 10';
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());

/**
 * Inventario › Compras › Registrar compra: un lote de productos terminados con su costo.
 * Cuatro pasos (qué llegó, cuánto costaron las prendas lisas, qué más pagaste, cuándo y
 * de quién) y un resumen al lado con lo que cuesta cada prenda y lo que dejaría venderlo
 * todo. Con el módulo de ropa, las cantidades van por talla y la prenda lisa se cobra por
 * talla, por docena surtida o con un monto por todas.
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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly store = computed(() => this.stores.active());
  protected readonly hasApparel = computed(() => this.store()?.modules.includes('apparel') ?? false);
  protected readonly money = (n: number) => formatMoney(n, 'BOB');

  protected readonly purchasedOn = signal(today());
  protected readonly supplier = signal('');
  protected readonly note = signal('');
  protected readonly rows = signal<GridRow[]>([]);
  protected readonly others = signal<OtherLine[]>([]);
  protected readonly costs = signal<Cost[]>([]);
  /** Los costos se propusieron de la última compra registrada. */
  protected readonly costsRemembered = signal(false);
  protected readonly blankMode = signal<BlankMode>('size');
  /** Monto por todas las prendas lisas («Un precio por todo»). */
  protected readonly blankTotal = signal('');
  protected readonly costPlaceholder = costPlaceholder;
  protected readonly saving = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  /** Precios guardados de prendas lisas (por clave prenda|bolsillo|talla) y los cambiados aquí. */
  private readonly saved = signal<Record<string, SavedPrice>>({});
  private readonly edits = signal<Record<string, PriceText>>({});

  protected readonly productQuery = signal('');
  protected readonly productResults = signal<Choice[] | null>(null);
  protected readonly pickerOpen = signal(false);
  /** Diseños y colores que se están trayendo con todas sus tallas. */
  protected readonly adding = signal<ReadonlySet<string>>(new Set());
  private readonly searchProducts = debounced(
    (q) => this.search(q),
    (choices) => this.productResults.set(choices),
  );

  /** Tallas de todas las filas, en el orden de la etiqueta. */
  protected readonly sizes = computed(() => [...new Set(this.rows().flatMap((r) => Object.keys(r.variants)))].sort(compareSizes));

  /** Prendas lisas que llegan (todas las filas de tallas). */
  protected readonly blankUnits = computed(() => this.rows().reduce((n, r) => n + this.rowTotal(r), 0));

  /** «Un precio por todo»: centavos escritos (null si falta o no es válido). */
  private readonly blankTotalCents = computed(() => {
    const n = valid(price(this.blankTotal()));
    return n === null ? null : cents(n);
  });

  protected readonly groups = computed<BlankGroup[]>(() => {
    const mode = this.blankMode();
    const allUnits = this.blankUnits();
    const totalCents = this.blankTotalCents();
    const byKey = new Map<string, { garment: string; pocket: boolean; rows: GridRow[] }>();
    for (const row of this.rows()) {
      const key = groupKey(row.garment, row.pocket);
      const group = byKey.get(key) ?? { garment: row.garment, pocket: row.pocket, rows: [] };
      group.rows.push(row);
      byKey.set(key, group);
    }
    return [...byKey].map(([key, g]) => {
      const names = [...new Set(g.rows.flatMap((r) => Object.keys(r.variants)))].sort(compareSizes);
      // Las docenas se cuentan por talla en todo el lote, sumando diseños y colores.
      const unitsOf = (size: string) => g.rows.reduce((n, r) => n + (r.variants[size] ? quantity(r.quantities[size]) : 0), 0);
      const units = names.reduce((n, size) => n + unitsOf(size), 0);

      const mixedKey = blankPriceKey(g.garment, g.pocket, BLANK_MIXED_SIZE);
      const mixedText = this.priceOf(mixedKey);
      const mixedLot = blankLotCost(units, valid(price(mixedText.unit)), valid(price(mixedText.dozen)));
      const mixed: MixedCharge = {
        priceKey: mixedKey,
        units,
        dozens: mixedLot?.dozens ?? 0,
        loose: mixedLot?.loose ?? units,
        hasPrice: mixedLot !== null,
        cents: mixedLot?.cents ?? 0,
        baseCost: mixedLot && units ? Math.round(mixedLot.cents / units) / 100 : 0,
      };
      const evenCost = totalCents !== null && allUnits ? Math.round(totalCents / allUnits) / 100 : 0;

      const sizes = names.map((size): SizeColumn => {
        const sizeUnits = unitsOf(size);
        const priceKey = blankPriceKey(g.garment, g.pocket, size);
        const text = this.priceOf(priceKey);
        const lot = blankLotCost(sizeUnits, valid(price(text.unit)), valid(price(text.dozen)));
        const bySize = {
          dozens: lot?.dozens ?? 0,
          loose: lot?.loose ?? sizeUnits,
          hasPrice: lot !== null,
          total: (lot?.cents ?? 0) / 100,
          baseCost: lot && sizeUnits ? Math.round(lot.cents / sizeUnits) / 100 : 0,
        };
        const shared =
          mode === 'mixed'
            ? { hasPrice: mixed.hasPrice, baseCost: mixed.baseCost }
            : { hasPrice: totalCents !== null && totalCents > 0, baseCost: evenCost };
        return { size, priceKey, units: sizeUnits, ...bySize, ...(mode === 'size' ? {} : shared) };
      });
      const bought = sizes.filter((s) => s.units > 0);
      const total =
        mode === 'size'
          ? sizes.reduce((n, s) => n + cents(s.total), 0) / 100
          : mode === 'mixed'
            ? mixed.cents / 100
            : totalCents !== null && allUnits
              ? Math.round((totalCents * units) / allUnits) / 100
              : 0;
      return {
        key,
        title: blankTitle(g.garment, g.pocket),
        garment: g.garment,
        pocket: g.pocket,
        designs: [...new Set(g.rows.map((r) => r.name))].join(', '),
        sizes,
        bought,
        bySize: bought.map((s) => `${s.size} ${s.units}`).join(', '),
        sizeRange: bought.length > 1 ? `${bought[0].size}–${bought[bought.length - 1].size}` : (bought[0]?.size ?? ''),
        units,
        mixed,
        total,
      };
    });
  });

  /** Lo pagado por las prendas lisas, en centavos exactos (sin redondear cada una). */
  private readonly blankCents = computed(() => {
    const mode = this.blankMode();
    if (mode === 'total') return this.blankUnits() ? (this.blankTotalCents() ?? 0) : 0;
    return this.groups().reduce((n, g) => n + (mode === 'mixed' ? g.mixed.cents : g.sizes.reduce((m, s) => m + cents(s.total), 0)), 0);
  });

  /** Costo de compra por unidad de cada prenda lisa y talla. */
  private readonly baseCostOf = computed(() => {
    const map = new Map<string, number>();
    for (const g of this.groups()) for (const s of g.sizes) map.set(`${g.key}|${s.size}`, s.baseCost);
    return map;
  });

  /** Lo que se registra: cada talla con cantidad, y los demás productos. */
  private readonly lines = computed<SendLine[]>(() => {
    const lines: SendLine[] = [];
    const base = this.baseCostOf();
    for (const row of this.rows()) {
      const group = groupKey(row.garment, row.pocket);
      for (const size of this.sizes()) {
        const item = row.variants[size];
        const q = quantity(row.quantities[size]);
        if (item && q > 0) lines.push({ item, quantity: q, baseCost: base.get(`${group}|${size}`) ?? 0, kind: 'cell', row: row.key, size });
      }
    }
    this.others().forEach((l, index) =>
      lines.push({ item: l.item, quantity: quantity(l.quantity), baseCost: amount(l.baseCost) ?? 0, kind: 'other', index }),
    );
    return lines;
  });

  /** Costos con monto válido (lo demás no cuenta hasta corregirlo). */
  private readonly validCosts = computed(() =>
    this.costs()
      .map((c) => ({ concept: c.concept.trim() || 'Otro costo', amount: amount(c.amount) ?? 0, perUnit: c.perUnit }))
      .filter((c) => c.amount > 0),
  );

  /** Lo pagado por las prendas antes de la manufactura, exacto. */
  protected readonly baseTotal = computed(
    () => (this.blankCents() + this.others().reduce((n, l) => n + cents(amount(l.baseCost) ?? 0) * quantity(l.quantity), 0)) / 100,
  );

  protected readonly breakdown = computed(() => purchaseCosts(this.lines(), this.validCosts(), this.baseTotal()));

  /** Si se vende todo a los precios de hoy (sin descuentos ni envío). */
  protected readonly projection = computed(() => {
    const lines = this.lines();
    const revenue = lines.reduce((n, l) => n + cents(l.item.priceBob) * l.quantity, 0) / 100;
    const total = this.breakdown().total;
    const units = this.breakdown().units;
    if (!units || !revenue) return null;
    const profit = Math.round((revenue - total) * 100) / 100;
    return { revenue, profit, perUnit: Math.round((profit / units) * 100) / 100, margin: Math.round((profit / revenue) * 100) };
  });

  /** Cada costo como aparece en el resumen: «Estampado, Bs 8 × 21» → Bs 168. */
  protected readonly costLines = computed(() => {
    const units = this.breakdown().units;
    return this.validCosts().map((c) => ({
      concept: c.concept,
      detail: c.perUnit ? `${this.money(c.amount)} × ${units}` : 'Para todo el lote',
      total: c.perUnit ? (cents(c.amount) * units) / 100 : c.amount,
    }));
  });

  /**
   * Lo que cuesta cada prenda, por prenda lisa, para el resumen. Las tallas seguidas con el
   * mismo costo van juntas («S M L Bs 28,67»), así el resumen cabe en la pantalla.
   */
  protected readonly unitCosts = computed(() =>
    this.groups()
      .filter((g) => g.bought.length)
      .map((g) => {
        const chips: { size: string; hasPrice: boolean; cost: number }[] = [];
        for (const s of g.bought) {
          const cost = this.finalCost(s.baseCost);
          const last = chips[chips.length - 1];
          if (last && last.cost === cost && last.hasPrice === s.hasPrice) last.size += ` ${s.size}`;
          else chips.push({ size: s.size, hasPrice: s.hasPrice, cost });
        }
        return { key: g.key, title: g.title, sizes: chips };
      }),
  );

  /** Todas las prendas del lote cuestan lo mismo (un precio por todo, sin otros productos). */
  protected readonly sameCost = computed(() => {
    const chips = this.unitCosts().flatMap((g) => g.sizes);
    return !this.others().length && chips.length > 0 && chips.every((c) => c.hasPrice && c.cost === chips[0].cost) ? chips[0].cost : null;
  });

  /** Propuestas para añadir un costo que aún no está. */
  protected readonly costChips = computed(() => {
    const used = new Set(this.costs().map((c) => c.concept.trim().toLowerCase()));
    const all = this.hasApparel() ? [...APPAREL_COST_SUGGESTIONS, ...PURCHASE_COST_SUGGESTIONS] : PURCHASE_COST_SUGGESTIONS;
    return all.filter((s) => !used.has(s.toLowerCase()));
  });

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    effect(() => {
      const store = this.store();
      if (!store) return;
      untracked(() => {
        this.restoreDefaults(store.id);
        if (this.hasApparel()) void this.loadSaved(store.id);
        // La lista ya está lista cuando se abre la búsqueda.
        this.searchProducts('');
      });
    });
  }

  hasUnsavedChanges(): boolean {
    return (
      !this.saving() &&
      (this.rows().length > 0 ||
        this.others().length > 0 ||
        !!this.supplier().trim() ||
        !!this.note().trim() ||
        !!this.blankTotal().trim() ||
        Object.keys(this.edits()).length > 0)
    );
  }

  private async loadSaved(storeId: string): Promise<void> {
    try {
      const list = await this.blankPrices.list(storeId);
      this.saved.set(Object.fromEntries(list.map((p) => [blankPriceKey(p.garment, p.pocket, p.size), { unit: p.unitPrice, dozen: p.dozenPrice }])));
    } catch {
      // Sin la tabla, los precios se escriben a mano; la consulta de cada diseño trae los suyos.
    }
  }

  // ---- Costos y forma de cobro de la última compra (en este navegador) ----

  private defaultsKey(storeId: string): string {
    return `os:purchase-defaults:${storeId}`;
  }

  /** Propone lo de la última compra; sin ella, el estampado DTF y el planchado (ropa). */
  private restoreDefaults(storeId: string): void {
    const initial: Cost[] = this.hasApparel()
      ? [
          { concept: 'Estampado DTF', amount: '', perUnit: true },
          { concept: 'Planchado', amount: '', perUnit: true },
        ]
      : [];
    this.costs.set(initial);
    try {
      const raw = localStorage.getItem(this.defaultsKey(storeId));
      const saved = raw ? (JSON.parse(raw) as Partial<PurchaseDefaults>) : null;
      if (saved?.blankMode && BLANK_MODES.includes(saved.blankMode)) this.blankMode.set(saved.blankMode);
      if (Array.isArray(saved?.costs) && saved.costs.length) {
        this.costs.set(saved.costs.map((c) => ({ concept: String(c.concept ?? ''), amount: String(c.amount ?? ''), perUnit: c.perUnit !== false })));
        this.costsRemembered.set(true);
      }
    } catch {
      // Un dato viejo o roto no impide registrar: se queda la propuesta inicial.
    }
  }

  private rememberDefaults(storeId: string, costs: Cost[]): void {
    try {
      const defaults: PurchaseDefaults = { costs, blankMode: this.blankMode() };
      localStorage.setItem(this.defaultsKey(storeId), JSON.stringify(defaults));
    } catch {
      // Sin almacenamiento, la próxima compra empieza con la propuesta inicial.
    }
  }

  // ---- Precios de prendas lisas ----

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

  protected setBlankMode(mode: BlankMode): void {
    this.blankMode.set(mode);
    this.errors.set({});
  }

  /** «1 docena + 2 sueltas», «2 docenas», «5 sueltas». */
  protected chargeText(col: { dozens: number; loose: number }): string {
    const parts: string[] = [];
    if (col.dozens) parts.push(`${col.dozens} ${col.dozens === 1 ? 'docena' : 'docenas'}`);
    if (col.loose) parts.push(`${col.loose} ${col.loose === 1 ? 'suelta' : 'sueltas'}`);
    return parts.join(' + ');
  }

  // ---- Lo que cuesta cada prenda ----

  protected finalCost(baseCost: number): number {
    return (cents(baseCost) + cents(this.breakdown().sharedPerUnit)) / 100;
  }

  protected otherFinalCost(line: OtherLine): number {
    return this.finalCost(amount(line.baseCost) ?? 0);
  }

  protected rowTotal(row: GridRow): number {
    return Object.keys(row.variants).reduce((n, size) => n + quantity(row.quantities[size]), 0);
  }

  protected sizeTotal(size: string): number {
    return this.rows().reduce((n, r) => n + (r.variants[size] ? quantity(r.quantities[size]) : 0), 0);
  }

  /** «Bs 1.500 ÷ 62 = Bs 24,19 cada una». */
  protected readonly blankTotalEffect = computed(() => {
    const t = this.blankTotalCents();
    const units = this.blankUnits();
    if (t === null || !units) return null;
    return `${this.money(t / 100)} ÷ ${units} = ${this.money(Math.round(t / units) / 100)} cada una`;
  });

  /** «× 21 = Bs 168» o «÷ 21 = Bs 1,43 c/u»: lo que hace el costo en este lote. */
  protected costEffect(c: Cost): string | null {
    const n = amount(c.amount);
    const units = this.breakdown().units;
    if (!n || !units) return null;
    return c.perUnit ? `× ${units} = ${this.money((cents(n) * units) / 100)}` : `÷ ${units} = ${this.money(Math.round(cents(n) / units) / 100)} c/u`;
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
    this.pickerOpen.set(true);
    this.searchProducts(value.trim());
  }

  protected openPicker(): void {
    this.pickerOpen.set(true);
    if (this.productResults() === null) this.searchProducts(this.productQuery().trim());
  }

  /** Se cierra al salir el foco de la búsqueda y su lista (no al pulsar un resultado). */
  protected onPickerFocusOut(event: FocusEvent, box: HTMLElement): void {
    if (!box.contains(event.relatedTarget as Node | null)) this.pickerOpen.set(false);
  }

  /** Enter con un solo resultado por añadir lo añade (también sirve con lector de códigos). */
  protected onSearchEnter(event: Event): void {
    event.preventDefault();
    const pending = (this.productResults() ?? []).filter((c) => !this.added(c));
    if (pending.length === 1) void this.add(pending[0]);
  }

  /** Esc cierra la lista sin borrar lo escrito (en un campo de búsqueda, Esc lo vaciaría y la reabriría). */
  protected closePicker(event?: Event): void {
    event?.preventDefault();
    this.pickerOpen.set(false);
  }

  /** Añade la fila; la lista sigue abierta para sumar otros colores seguidos. */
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
      // La búsqueda pudo cortarse a mitad del diseño: se traen todas sus tallas.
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

  /** Añade un costo; el transporte se propone para todo el lote, lo demás por prenda. */
  protected addCost(concept = ''): void {
    this.costs.update((list) => [...list, { concept, amount: '', perUnit: !isLotCost(concept) }]);
    // El foco va al monto de la fila nueva (o al concepto si es «Otro costo»).
    setTimeout(() => {
      const rows = this.host.nativeElement.querySelectorAll<HTMLElement>('.extra');
      rows[rows.length - 1]?.querySelector<HTMLInputElement>(concept ? 'input.num' : 'input')?.focus();
    });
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
    for (const row of this.rows()) {
      for (const size of Object.keys(row.variants)) {
        const text = (row.quantities[size] ?? '').trim();
        if (text && !/^\d+$/.test(text)) errors[this.cellKey(row.key, size)] = 'Solo enteros';
      }
      if (!this.rowTotal(row)) errors[`row.${row.key}`] = 'Escribe cuántas llegaron de alguna talla, o quita la fila';
    }
    const checkPrice = (key: string) => {
      const text = this.priceOf(key);
      if (Number.isNaN(price(text.unit))) errors[`price.${key}.unit`] = 'Ej.: 20 o 17,50';
      if (Number.isNaN(price(text.dozen))) errors[`price.${key}.dozen`] = 'Ej.: 210';
    };
    const mode = this.blankMode();
    for (const group of this.groups()) {
      if (!group.bought.length) continue;
      if (mode === 'size') for (const col of group.bought) checkPrice(col.priceKey);
      if (mode === 'mixed') checkPrice(group.mixed.priceKey);
    }
    if (mode === 'total' && this.blankUnits() && Number.isNaN(price(this.blankTotal()))) errors['blankTotal'] = 'Ej.: 1500 o 1500,50';
    this.others().forEach((l, i) => {
      if (quantity(l.quantity) < 1) errors[`other.${i}.quantity`] = 'Al menos 1';
      if (amount(l.baseCost) === null) errors[`other.${i}.baseCost`] = 'Ej.: 45 o 45,50';
    });
    if (!this.rows().length && !this.others().length) errors['items'] = 'Busca y añade lo que llegó';
    costs.forEach((c) => {
      const i = this.costs().indexOf(c);
      if (!c.concept.trim()) errors[`costs.${i}.concept`] = 'Escribe qué es';
      const n = amount(c.amount);
      if (n === null || n <= 0) errors[`costs.${i}.amount`] = 'Ej.: 15 o 12,50';
    });
    return errors;
  }

  /** Precios usados en esta compra que cambiaron (sin ninguno, se borra el guardado). */
  private changedPrices(): BlankPriceRowInput[] {
    const rows: BlankPriceRowInput[] = [];
    const push = (group: BlankGroup, key: string, size: string) => {
      const edited = this.edits()[key];
      if (!edited) return;
      const unit = price(edited.unit);
      const dozen = price(edited.dozen);
      const saved = this.saved()[key];
      if (unit === (saved?.unit ?? null) && dozen === (saved?.dozen ?? null)) return;
      rows.push({ garment: group.garment, pocket: group.pocket, size, unitPrice: unit, dozenPrice: dozen });
    };
    for (const group of this.groups()) {
      if (!group.bought.length) continue;
      if (this.blankMode() === 'size') for (const col of group.bought) push(group, col.priceKey, col.size);
      if (this.blankMode() === 'mixed') push(group, group.mixed.priceKey, BLANK_MIXED_SIZE);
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
      // Lo que cobró el proveedor, exacto: cada unidad va redondeada al centavo.
      baseTotal: this.baseTotal(),
    };
    this.saving.set(true);
    try {
      const saved = await this.api.create(store.id, input);
      this.rememberDefaults(store.id, costs);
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
      const fields = this.mapApiErrors(apiFields(e), lines, costs);
      // El total no tiene campo propio salvo con «Un precio por todo»: va en el aviso.
      const base = fields['baseTotal'];
      delete fields['baseTotal'];
      if (base && this.blankMode() === 'total') fields['blankTotal'] = base;
      this.errors.set({ ...fields, form: base && this.blankMode() !== 'total' ? base : apiMessage(e, 'No se pudo registrar la compra. Inténtalo otra vez') });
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
      // Los costos sin monto no se enviaron: los índices de costs.N se refieren a `costs`.
      const cost = /^costs\.(\d+)\.(.+)$/.exec(k);
      out[cost ? `costs.${this.costs().indexOf(costs[Number(cost[1])])}.${cost[2]}` : k] = v;
    }
    return out;
  }
}
