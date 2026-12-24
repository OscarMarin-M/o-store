import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  addMonths,
  expenseInputSchema,
  issuesToFields,
  type ExpenseCategory,
  type ExpenseDto,
  type ExpenseMonthDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../../core/api-error';
import { ConfirmService } from '../../core/confirm.service';
import { formatDay, todayInLaPaz } from '../../core/dates';
import { formatMoney, parseAmount } from '../../core/money';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { warnBeforeUnload, type HasUnsavedChanges } from '../../core/unsaved';
import { OS_UI } from '../../ui/ui';
import { ExpensesApi } from './expenses-api';

const monthName = new Intl.DateTimeFormat('es-BO', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Gastos del negocio mes a mes: se anotan en la misma pantalla y Reportes los resta de la ganancia. */
@Component({
  selector: 'os-expenses-page',
  imports: [MatButtonModule, RouterLink, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './expenses-page.html',
  styleUrl: './expenses-page.scss',
})
export class ExpensesPage implements HasUnsavedChanges {
  private readonly api = inject(ExpensesApi);
  private readonly stores = inject(StoresService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly form = viewChild<ElementRef<HTMLFormElement>>('form');

  /** `?mes=2026-12`; sin él, el mes en curso. */
  readonly mes = input<string>();

  protected readonly store = computed(() => this.stores.active());
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly day = (d: string) => formatDay(`${d}T12:00:00Z`);
  protected readonly categories = EXPENSE_CATEGORIES;
  protected readonly labels = EXPENSE_CATEGORY_LABELS;
  protected readonly thisMonth = todayInLaPaz().slice(0, 7);
  protected readonly month = computed(() => (/^\d{4}-(0[1-9]|1[0-2])$/.test(this.mes() ?? '') ? (this.mes() as string) : this.thisMonth));
  protected readonly monthText = computed(() => monthName.format(new Date(`${this.month()}-15T00:00:00Z`)));

  protected readonly data = signal<ExpenseMonthDto | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');

  // Formulario: gasto nuevo, o el que se está corrigiendo.
  protected readonly editing = signal<ExpenseDto | null>(null);
  protected readonly amount = signal('');
  protected readonly category = signal<ExpenseCategory | ''>('');
  protected readonly detail = signal('');
  protected readonly spentOn = signal(todayInLaPaz());
  protected readonly monthly = signal(false);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      const month = this.month();
      if (id) untracked(() => void this.load(id, month));
    });
  }

  hasUnsavedChanges(): boolean {
    const e = this.editing();
    if (this.busy()) return false;
    if (!e) return !!(this.amount().trim() || this.detail().trim());
    return parseAmount(this.amount()) !== e.amount || this.category() !== e.category || this.detail().trim() !== (e.detail ?? '') || this.spentOn() !== e.spentOn || this.monthly() !== e.monthly;
  }

  protected goTo(offset: number): void {
    const month = addMonths(this.month(), offset);
    void this.router.navigate([], { queryParams: { mes: month === this.thisMonth ? null : month }, queryParamsHandling: 'merge' });
  }

  protected share(amount: number): number {
    const total = this.data()?.total ?? 0;
    return total ? (amount / total) * 100 : 0;
  }

  protected edit(e: ExpenseDto): void {
    this.editing.set(e);
    this.amount.set(String(e.amount).replace('.', ','));
    this.category.set(e.category);
    this.detail.set(e.detail ?? '');
    this.spentOn.set(e.spentOn);
    this.monthly.set(e.monthly);
    this.errors.set({});
    this.message.set(null);
    const form = this.form()?.nativeElement;
    form?.scrollIntoView({ block: 'nearest' });
    form?.querySelector('input')?.focus();
  }

  /** Deja el formulario listo para otro: la fecha se conserva, que suele repetirse. */
  protected reset(): void {
    if (this.editing()) this.spentOn.set(todayInLaPaz());
    this.editing.set(null);
    this.amount.set('');
    this.category.set('');
    this.detail.set('');
    this.monthly.set(false);
    this.errors.set({});
    this.message.set(null);
  }

  protected clear(field: string): void {
    this.message.set(null);
    this.errors.update((errors) => Object.fromEntries(Object.entries(errors).filter(([k]) => k !== field)));
  }

  protected async save(): Promise<void> {
    const store = this.store();
    if (!store || this.busy()) return;
    const parsed = expenseInputSchema.safeParse({
      amount: parseAmount(this.amount()) ?? undefined,
      category: this.category() || undefined,
      detail: this.detail(),
      spentOn: this.spentOn(),
      monthly: this.monthly(),
    });
    if (!parsed.success) return this.errors.set(issuesToFields(parsed.error.issues));
    const editing = this.editing();
    await this.run('No se pudo guardar el gasto.', async () => {
      if (editing) await this.api.update(store.id, editing.id, parsed.data);
      else await this.api.create(store.id, parsed.data);
      const month = parsed.data.spentOn.slice(0, 7);
      const elsewhere = month !== this.month();
      this.toast.ok(`${editing ? 'Gasto corregido' : 'Gasto anotado'}${elsewhere ? `, está en ${monthName.format(new Date(`${month}-15T00:00:00Z`))}` : ''}.`);
      this.reset();
      await this.load(store.id, this.month());
    });
  }

  protected async remove(e: ExpenseDto): Promise<void> {
    const store = this.store();
    if (!store) return;
    const ok = await this.confirm.ask({
      title: `¿Borrar este gasto de ${this.money(e.amount)}?`,
      message: `${this.labels[e.category]}${e.detail ? `, ${e.detail}` : ''}, del ${this.day(e.spentOn)}. Deja de contar en Reportes.`,
      confirmLabel: 'Borrar gasto',
      destructive: true,
    });
    if (!ok) return;
    await this.run('No se pudo borrar el gasto.', async () => {
      await this.api.remove(store.id, e.id);
      if (this.editing()?.id === e.id) this.reset();
      this.toast.ok('Gasto borrado.');
      await this.load(store.id, this.month());
    });
  }

  protected async copyMonthly(): Promise<void> {
    const store = this.store();
    if (!store) return;
    await this.run('No se pudieron copiar los gastos fijos.', async () => {
      await this.api.copyMonthly(store.id, this.month());
      this.toast.ok('Gastos fijos copiados. Corrige el monto si alguno cambió.');
      await this.load(store.id, this.month());
    });
  }

  private async run(fallback: string, action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      await action();
    } catch (error) {
      const fields = apiFields(error);
      this.errors.set(fields);
      if (!Object.keys(fields).length) this.message.set(apiMessage(error, fallback));
    } finally {
      this.busy.set(false);
    }
  }

  protected async load(storeId: string, month: string): Promise<void> {
    this.state.set('loading');
    try {
      const data = await this.api.month(storeId, month);
      // Pudo cambiar de mes mientras cargaba.
      if (month !== this.month()) return;
      this.data.set(data);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }
}
