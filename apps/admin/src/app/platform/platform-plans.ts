import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, Injector, input, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  addMonthsToDate,
  planState,
  storePaymentInputSchema,
  storePlanInputSchema,
  type StoreDto,
  type StorePaymentDto,
  type StorePlanDto,
} from '@o-stores/contracts';
import { apiFields, apiMessage } from '../core/api-error';
import { ConfirmService } from '../core/confirm.service';
import { formatDate, todayInLaPaz } from '../core/dates';
import { formatMoney, parseAmount } from '../core/money';
import type { BadgeTone } from '../ui/badge';
import { OS_UI } from '../ui/ui';
import { PlansApi } from './plans-api';

interface Row {
  store: StoreDto;
  plan: StorePlanDto | null;
  state: { tone: BadgeTone; text: string } | null;
  overdue: number;
}

const days = (n: number) => (n === 1 ? '1 día' : `${n} días`);

/** Plataforma › Tiendas: qué paga cada tienda, hasta cuándo, y registrar sus pagos. */
@Component({
  selector: 'os-platform-plans',
  imports: [MatButtonModule, OS_UI],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './platform-plans.html',
  styleUrl: './platform-plans.scss',
})
export class PlatformPlans {
  readonly stores = input.required<StoreDto[]>();

  private readonly api = inject(PlansApi);
  private readonly confirm = inject(ConfirmService);
  private readonly injector = inject(Injector);
  private readonly form = viewChild<ElementRef<HTMLFormElement>>('form');

  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly date = formatDate;
  protected readonly monthChoices = [1, 2, 3, 6, 12];
  private readonly today = todayInLaPaz();

  protected readonly plans = signal<Map<string, StorePlanDto> | null>(null);
  protected readonly loadError = signal('');
  /** Qué se está haciendo y con qué tienda. */
  protected readonly open = signal<{ mode: 'pay' | 'plan'; storeId: string } | null>(null);
  protected readonly payments = signal<StorePaymentDto[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly message = signal('');
  protected readonly saved = signal('');

  // Campos de los dos formularios.
  protected readonly name = signal('');
  protected readonly amount = signal('');
  protected readonly paidUntil = signal('');
  protected readonly paidOn = signal('');
  protected readonly reference = signal('');
  protected readonly months = signal(1);

  protected readonly rows = computed<Row[]>(() =>
    this.stores().map((store) => {
      const plan = this.plans()?.get(store.id) ?? null;
      if (!plan) return { store, plan, state: null, overdue: 0 };
      const s = planState(plan.paidUntil, this.today);
      const state =
        s.kind === 'overdue'
          ? { tone: 'danger' as const, text: `Venció hace ${days(s.days)}` }
          : s.kind === 'soon'
            ? { tone: 'warning' as const, text: s.days ? `Vence en ${days(s.days)}` : 'Vence hoy' }
            : { tone: 'ok' as const, text: 'Al día' };
      return { store, plan, state, overdue: s.kind === 'overdue' ? s.days : 0 };
    }),
  );
  protected readonly current = computed(() => this.rows().find((r) => r.store.id === this.open()?.storeId) ?? null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set('');
    try {
      const list = await this.api.list();
      this.plans.set(new Map(list.map((p) => [p.storeId, p])));
    } catch (e) {
      this.loadError.set(apiMessage(e, 'No se pudieron cargar los planes.'));
    }
  }

  protected openPlan(row: Row): void {
    this.start('plan', row);
    this.name.set(row.plan?.name ?? '');
    this.amount.set(row.plan ? this.typed(row.plan.monthlyAmount) : '');
    this.paidUntil.set(row.plan?.paidUntil ?? addMonthsToDate(this.today, 1));
  }

  protected openPay(row: Row): void {
    this.start('pay', row);
    this.paidOn.set(this.today);
    this.reference.set('');
    this.setMonths(1);
    void this.loadPayments(row.store.id);
  }

  /** Cambiar los meses propone monto y fecha; los dos se pueden corregir a mano. */
  protected setMonths(n: number): void {
    const plan = this.current()?.plan;
    if (!plan) return;
    this.months.set(n);
    this.amount.set(this.typed(Math.round(plan.monthlyAmount * 100 * n) / 100));
    this.paidUntil.set(addMonthsToDate(plan.paidUntil, n));
    this.errors.set({});
  }

  protected clear(field: string): void {
    this.message.set('');
    this.errors.update(({ [field]: _, ...rest }) => rest);
  }

  protected close(): void {
    this.open.set(null);
  }

  protected async savePlan(): Promise<void> {
    const row = this.current();
    if (!row || this.busy()) return;
    const parsed = storePlanInputSchema.safeParse({
      name: this.name(),
      monthlyAmount: parseAmount(this.amount()),
      paidUntil: this.paidUntil(),
    });
    if (!parsed.success) return this.showErrors(parsed.error.issues);
    await this.run('No se pudo guardar el plan.', async () => {
      this.put(await this.api.save(row.store.id, parsed.data));
      this.saved.set(`Plan de ${row.store.name} guardado.`);
    });
  }

  protected async pay(): Promise<void> {
    const row = this.current();
    if (!row?.plan || this.busy()) return;
    const parsed = storePaymentInputSchema.safeParse({
      amount: parseAmount(this.amount()),
      paidOn: this.paidOn(),
      previousUntil: row.plan.paidUntil,
      paidUntil: this.paidUntil(),
      reference: this.reference(),
    });
    if (!parsed.success) return this.showErrors(parsed.error.issues);
    await this.run('No se pudo registrar el pago.', async () => {
      const plan = await this.api.pay(row.store.id, parsed.data);
      this.put(plan);
      this.saved.set(`Pago de ${row.store.name} registrado: pagado hasta el ${this.date(plan.paidUntil)}.`);
    });
  }

  protected async removePlan(): Promise<void> {
    const row = this.current();
    if (!row || this.busy()) return;
    const sure = await this.confirm.ask({
      title: `¿Quitar el plan de ${row.store.name}?`,
      message: 'Dejará de contar vencimientos y de avisar al dueño. La tienda sigue abierta y sus pagos anotados no se borran.',
      confirmLabel: 'Quitar plan',
      destructive: true,
    });
    if (!sure) return;
    await this.run('No se pudo quitar el plan.', async () => {
      await this.api.remove(row.store.id);
      this.plans.update((m) => new Map([...(m ?? [])].filter(([id]) => id !== row.store.id)));
      this.saved.set(`${row.store.name} quedó sin plan.`);
    });
  }

  protected async undo(payment: StorePaymentDto): Promise<void> {
    const row = this.current();
    if (!row || this.busy()) return;
    const sure = await this.confirm.ask({
      title: `¿Anular el pago de ${this.money(payment.amount)}?`,
      message: `${row.store.name} volverá a estar pagada hasta el ${this.date(payment.previousUntil)}.`,
      confirmLabel: 'Anular pago',
      destructive: true,
    });
    if (!sure) return;
    await this.run('No se pudo anular el pago.', async () => {
      await this.api.undoPayment(row.store.id, payment.id);
      await this.load();
      this.saved.set(`Pago de ${row.store.name} anulado.`);
    });
  }

  private async loadPayments(storeId: string): Promise<void> {
    this.payments.set(null);
    try {
      const list = await this.api.payments(storeId);
      if (this.open()?.storeId === storeId) this.payments.set(list);
    } catch {
      // Es información de apoyo: sin ella se puede registrar el pago igual.
    }
  }

  private start(mode: 'pay' | 'plan', row: Row): void {
    this.errors.set({});
    this.message.set('');
    this.saved.set('');
    this.open.set({ mode, storeId: row.store.id });
    // El formulario aparece encima de la lista: se lleva la vista y el foco hasta él.
    afterNextRender(() => {
      const form = this.form()?.nativeElement;
      form?.scrollIntoView({ block: 'start' });
      form?.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  private async run(fallback: string, work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.message.set('');
    try {
      await work();
      this.open.set(null);
    } catch (e) {
      this.errors.set(apiFields(e));
      this.message.set(apiMessage(e, fallback));
    } finally {
      this.busy.set(false);
    }
  }

  private put(plan: StorePlanDto): void {
    this.plans.update((m) => new Map(m ?? []).set(plan.storeId, plan));
  }

  private showErrors(issues: readonly { path: PropertyKey[]; message: string }[]): void {
    this.errors.set(Object.fromEntries([...issues].reverse().map((i) => [String(i.path[0]), i.message])));
  }

  /** 250.5 → «250,50»; 250 → «250». */
  private typed(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',');
  }
}
