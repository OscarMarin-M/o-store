import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import {
  APPAREL_MODULE,
  BLANK_PACK_SIZES,
  blankHasPocket,
  blankUnitCost,
  type BlankPriceDto,
  type BlankPriceRowInput,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { formatMoney } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { trackUnsaved, warnBeforeUnload } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { BlankPricesApi } from './blank-prices-api';

interface Row {
  size: string;
  price: string;
}

/** Una prenda (tipo y bolsillo) con su precio por talla; el paquete vale para todas las tallas. */
interface Group {
  garment: string;
  pocket: boolean;
  packSize: number;
  rows: Row[];
}

const DEFAULT_SIZES = ['S', 'M', 'L', 'XL'];

/** «210» o «17,50» → número; vacío → null; inválido → NaN. */
function price(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

const GARMENTS = (() => {
  const field = APPAREL_MODULE.fields.find((f) => f.key === 'garment');
  return field && 'options' in field ? field.options : [];
})();

/**
 * Inventario › Compras › Prendas lisas: lo que cobra el proveedor por cada prenda lisa,
 * según tipo, bolsillo y talla. Compras por lote llena con esto el costo de compra.
 */
@Component({
  selector: 'os-blank-prices-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './blank-prices-page.scss',
  template: `
    @if (store(); as store) {
      <a class="os-back" [routerLink]="['/tienda', store.id, 'inventario', 'compras']"><mat-icon>arrow_back</mat-icon>Volver a Compras</a>
      <header class="os-page-header">
        <div>
          <h1>Prendas lisas</h1>
          <p class="os-muted lead">
            Lo que te cobra tu proveedor por cada prenda lisa, según el tipo, el bolsillo y la talla. Al registrar una compra, el costo de compra de
            cada talla se llena solo.
          </p>
        </div>
        @if (hasApparel()) {
          <div class="actions">
            <button mat-flat-button class="os-primary" type="button" [disabled]="saving() || state() !== 'ready'" (click)="save()">
              <mat-icon>check</mat-icon>{{ saving() ? 'Guardando…' : 'Guardar precios' }}
            </button>
          </div>
        }
      </header>

      @if (!hasApparel()) {
        <os-empty icon="checkroom" heading="Esta tienda no vende ropa">
          Los precios de prendas lisas son del módulo de ropa. Si lo necesitas, pide que lo activen en Plataforma › Tiendas.
        </os-empty>
      } @else {
        @switch (state()) {
          @case ('loading') {
            <p class="os-muted">Cargando…</p>
          }
          @case ('error') {
            <os-notice kind="error">
              No se pudieron cargar los precios.
              <button mat-button type="button" (click)="load(store.id)"><mat-icon>refresh</mat-icon>Reintentar</button>
            </os-notice>
          }
          @default {
            @if (errors()['form']; as e) {
              <os-notice class="message" kind="error">{{ e }}</os-notice>
            }
            <div class="layout">
              @for (g of groups(); track groupKey(g); let gi = $index) {
                <os-form-section [heading]="groupLabel(g)" icon="checkroom" description="Las tallas sin precio no se guardan.">
                  <os-field label="Precio por" span="third" hint="Cómo te vende el proveedor.">
                    <select osControl [value]="g.packSize" (change)="setPack(gi, +$any($event.target).value)">
                      @for (p of packSizes; track p.value) {
                        <option [value]="p.value" [selected]="p.value === g.packSize">{{ p.label }}</option>
                      }
                    </select>
                  </os-field>
                  <div class="os-table-wrap span">
                    <table class="os-table sizes">
                      <thead>
                        <tr>
                          <th scope="col">Talla</th>
                          <th scope="col" class="os-num">Precio ({{ packLabel(g.packSize) }})</th>
                          <th scope="col" class="os-num">Por unidad</th>
                          <th scope="col"><span class="visually-hidden">Quitar</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (r of g.rows; track $index; let ri = $index) {
                          <tr>
                            <td data-label="Talla">
                              <os-field label="Talla" labelHidden [error]="errors()[gi + '.' + ri + '.size']">
                                <input osControl class="size" maxlength="20" autocomplete="off" placeholder="M" [value]="r.size" (input)="setRow(gi, ri, 'size', $any($event.target).value)" />
                              </os-field>
                            </td>
                            <td class="os-num" data-label="Precio">
                              <os-field label="Precio" labelHidden prefix="Bs" [error]="errors()[gi + '.' + ri + '.price']">
                                <input osControl class="num" inputmode="decimal" autocomplete="off" placeholder="0,00" [value]="r.price" (input)="setRow(gi, ri, 'price', $any($event.target).value)" />
                              </os-field>
                            </td>
                            <td class="os-num unit" data-label="Por unidad">{{ unitLabel(r, g.packSize) }}</td>
                            <td>
                              <button type="button" class="os-icon-button" [attr.aria-label]="'Quitar talla ' + (r.size || ri + 1)" title="Quitar" (click)="removeRow(gi, ri)">
                                <mat-icon>close</mat-icon>
                              </button>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <div osFormActions class="os-form-actions">
                    <button mat-button type="button" (click)="addRow(gi)"><mat-icon>add</mat-icon>Añadir talla</button>
                    <button mat-button type="button" (click)="removeGroup(gi)"><mat-icon>delete</mat-icon>Quitar esta prenda</button>
                  </div>
                </os-form-section>
              } @empty {
                <os-empty icon="checkroom" heading="Aún no hay precios">
                  Añade la primera prenda con el formulario de abajo. Ej.: Sudadera con capucha, con bolsillo, a Bs 210 la docena en talla M.
                </os-empty>
              }

              <os-form-section heading="Añadir prenda" icon="add" description="Cada tipo de prenda (y, en sudaderas, con o sin bolsillo) tiene su propia tabla de tallas.">
                <os-field label="Tipo de prenda" span="half" [error]="newError()">
                  <select osControl [value]="newGarment()" (change)="newGarment.set($any($event.target).value); newError.set(null)">
                    @for (o of garments; track o.value) {
                      <option [value]="o.value" [selected]="o.value === newGarment()">{{ o.label }}</option>
                    }
                  </select>
                </os-field>
                @if (pocketApplies(newGarment())) {
                  <label class="os-check pocket">
                    <input type="checkbox" [checked]="newPocket()" (change)="newPocket.set($any($event.target).checked); newError.set(null)" />
                    <strong>Con bolsillo canguro</strong>
                    <small>Si tu proveedor cobra distinto la sudadera con bolsillo.</small>
                  </label>
                }
                <div osFormActions class="os-form-actions">
                  <button mat-button type="button" (click)="addGroup()"><mat-icon>add</mat-icon>Añadir prenda con tallas S a XL</button>
                </div>
              </os-form-section>
            </div>
          }
        }
      }
    }
  `,
})
export class BlankPricesPage {
  private readonly api = inject(BlankPricesApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  protected readonly store = computed(() => this.stores.active());
  protected readonly hasApparel = computed(() => this.store()?.modules.includes('apparel') ?? false);
  protected readonly packSizes = BLANK_PACK_SIZES;
  protected readonly garments = GARMENTS;

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly groups = signal<Group[]>([]);
  protected readonly saving = signal(false);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly newGarment = signal<string>(GARMENTS[0]?.value ?? 'tshirt');
  protected readonly newPocket = signal(false);
  protected readonly newError = signal<string | null>(null);

  private readonly unsaved = trackUnsaved(
    () => this.state() === 'ready',
    () => this.groups(),
    () => this.saving(),
  );

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => (this.hasApparel() ? (this.store()?.id ?? null) : null));
    effect(() => {
      const id = storeId();
      if (id) untracked(() => void this.load(id));
    });
  }

  hasUnsavedChanges(): boolean {
    return this.unsaved.changed();
  }

  protected async load(storeId: string): Promise<void> {
    this.state.set('loading');
    try {
      this.groups.set(toGroups(await this.api.list(storeId)));
      this.errors.set({});
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  protected groupKey(g: Group): string {
    return `${g.garment}|${g.pocket}`;
  }

  protected groupLabel(g: Group): string {
    const name = GARMENTS.find((o) => o.value === g.garment)?.label ?? g.garment;
    if (!this.pocketApplies(g.garment)) return name;
    return `${name}, ${g.pocket ? 'con bolsillo' : 'sin bolsillo'}`;
  }

  protected pocketApplies(garment: string): boolean {
    return blankHasPocket(garment, true);
  }

  protected packLabel(size: number): string {
    return (BLANK_PACK_SIZES.find((p) => p.value === size)?.label ?? `${size} unidades`).toLowerCase();
  }

  protected unitLabel(r: Row, packSize: number): string {
    const p = price(r.price);
    if (p === null || Number.isNaN(p)) return '—';
    return formatMoney(blankUnitCost(p, packSize), 'BOB');
  }

  protected setPack(gi: number, packSize: number): void {
    this.groups.update((list) => list.map((g, i) => (i === gi ? { ...g, packSize } : g)));
  }

  protected setRow(gi: number, ri: number, field: keyof Row, value: string): void {
    this.groups.update((list) =>
      list.map((g, i) => (i === gi ? { ...g, rows: g.rows.map((r, j) => (j === ri ? { ...r, [field]: value } : r)) } : g)),
    );
    this.clearError(`${gi}.${ri}.${field}`);
  }

  protected addRow(gi: number): void {
    this.groups.update((list) => list.map((g, i) => (i === gi ? { ...g, rows: [...g.rows, { size: '', price: '' }] } : g)));
  }

  protected removeRow(gi: number, ri: number): void {
    this.groups.update((list) => list.map((g, i) => (i === gi ? { ...g, rows: g.rows.filter((_, j) => j !== ri) } : g)));
    this.errors.set({});
  }

  protected removeGroup(gi: number): void {
    this.groups.update((list) => list.filter((_, i) => i !== gi));
    this.errors.set({});
  }

  protected addGroup(): void {
    const garment = this.newGarment();
    const pocket = this.pocketApplies(garment) && this.newPocket();
    if (this.groups().some((g) => g.garment === garment && g.pocket === pocket)) {
      this.newError.set('Esa prenda ya está en la tabla');
      return;
    }
    const group: Group = { garment, pocket, packSize: 12, rows: DEFAULT_SIZES.map((size) => ({ size, price: '' })) };
    this.groups.update((list) => [...list, group]);
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.saving()) return;
    const { rows, index, errors } = this.collect();
    this.errors.set(errors);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    try {
      this.groups.set(toGroups(await this.api.replace(store.id, { rows })));
      this.unsaved.mark();
      this.toast.ok('Precios de prendas lisas guardados.');
    } catch (error) {
      // Los errores llegan por fila (rows.3.size): se devuelven a su talla.
      const fields = apiFields(error);
      const mapped: Record<string, string> = {};
      for (const [key, message] of Object.entries(fields)) {
        const m = /^rows\.(\d+)\.(\w+)$/.exec(key);
        const at = m ? index[Number(m[1])] : undefined;
        if (at) mapped[`${at}.${m?.[2] === 'packPrice' ? 'price' : 'size'}`] = message;
        else mapped['form'] ??= message;
      }
      if (!Object.keys(mapped).length) mapped['form'] = apiMessage(error, 'No se pudieron guardar los precios.');
      this.errors.set(mapped);
    } finally {
      this.saving.set(false);
    }
  }

  /** Filas a guardar (las tallas sin precio se omiten) y errores de lo escrito. */
  private collect(): { rows: BlankPriceRowInput[]; index: string[]; errors: Record<string, string> } {
    const rows: BlankPriceRowInput[] = [];
    const index: string[] = [];
    const errors: Record<string, string> = {};
    this.groups().forEach((g, gi) => {
      const seen = new Set<string>();
      g.rows.forEach((r, ri) => {
        const size = r.size.trim().toUpperCase();
        const p = price(r.price);
        if (p === null) return;
        if (Number.isNaN(p)) errors[`${gi}.${ri}.price`] = 'Escribe un importe, por ejemplo 210 o 17,50';
        if (!size) errors[`${gi}.${ri}.size`] = 'Escribe la talla. Ej.: M';
        else if (seen.has(size)) errors[`${gi}.${ri}.size`] = 'Esta talla ya tiene precio';
        seen.add(size);
        if (!Number.isNaN(p) && size) {
          rows.push({ garment: g.garment, pocket: g.pocket, size, packPrice: p, packSize: g.packSize });
          index.push(`${gi}.${ri}`);
        }
      });
    });
    return { rows, index, errors };
  }

  private clearError(key: string): void {
    if (!this.errors()[key] && !this.errors()['form']) return;
    this.errors.update((all) => {
      const rest = { ...all };
      delete rest[key];
      delete rest['form'];
      return rest;
    });
  }
}

/** Filas de la API agrupadas por prenda y bolsillo, en el orden en que llegan. */
function toGroups(rows: BlankPriceDto[]): Group[] {
  const groups: Group[] = [];
  for (const row of rows) {
    let g = groups.find((x) => x.garment === row.garment && x.pocket === row.pocket);
    if (!g) {
      g = { garment: row.garment, pocket: row.pocket, packSize: row.packSize, rows: [] };
      groups.push(g);
    }
    g.rows.push({ size: row.size, price: String(row.packPrice).replace('.', ',') });
  }
  return groups;
}
