import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  MAX_REPORT_DAYS,
  daysInRange,
  ORDER_CHANNELS,
  type DailyReportDto,
  type DaySummaryDto,
  type OrderChannel,
  type SalesBreakdownDto,
  type SalesReportDto,
  type SalesTotalsDto,
} from '@o-stores/contracts';
import { apiMessage } from '../../core/api-error';
import { formatMoney } from '../../core/money';
import { todayInLaPaz } from '../../core/dates';
import { StoresService } from '../../core/stores.service';
import { ToastService } from '../../core/toast.service';
import { OS_UI } from '../../ui/ui';
import { OsBarChart, type BarPoint } from './bar-chart';
import {
  DEFAULT_PERIOD,
  PERIODS,
  addDays,
  axisLabel,
  dayLabel,
  formatRange,
  isIsoDay,
  isPeriodKey,
  periodName,
  periodRange,
  type PeriodKey,
} from './report-dates';
import { axisMoney, changeText, share, type ChangeText } from './report-format';
import { CHANNEL_LABELS, ReportsApi, paymentLabel } from './reports-api';

interface Figure {
  label: string;
  value: string;
  change: ChangeText | null;
  /** Dato de apoyo bajo la cifra: «Margen 64 %». */
  note?: string;
}

interface Breakdown {
  heading: string;
  icon: string;
  note?: string;
  rows: { label: string; orders: number; revenue: number; share: number }[];
}

const units = new Intl.NumberFormat('es-BO');

/** Días por tanda en «Día a día». */
const DAILY_PAGE_DAYS = 10;

/** Inicio de una tanda que termina en `to`, sin salirse del periodo. */
function pageFrom(periodFrom: string, to: string): string {
  const start = addDays(to, -(DAILY_PAGE_DAYS - 1));
  return start < periodFrom ? periodFrom : start;
}

/**
 * Reportes de ventas (solo el dueño): ingresos, pedidos y desgloses de un
 * periodo comparado con el anterior. Periodo en la URL (`periodo`, `desde`, `hasta`).
 */
@Component({
  selector: 'os-reports-page',
  imports: [FormsModule, MatButtonModule, RouterLink, OS_UI, OsBarChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reports-page.html',
  styleUrl: './reports-page.scss',
})
export class ReportsPage {
  private readonly api = inject(ReportsApi);
  private readonly stores = inject(StoresService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly periods = PERIODS;
  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly axisMoney = axisMoney;
  protected readonly units = (n: number) => units.format(n);
  protected readonly range = formatRange;
  protected readonly periodName = periodName;
  protected readonly pct = (n: number) => Math.round(n);
  protected readonly dayLabel = dayLabel;
  protected readonly channelLabel = (c: OrderChannel) => CHANNEL_LABELS[c];
  protected readonly daily = signal<DailyReportDto | null>(null);
  protected readonly downloadingDaily = signal(false);
  protected readonly loadingMoreDaily = signal(false);
  /** Días del periodo que aún no se cargaron en «Día a día» (se piden de 10 en 10, hacia atrás). */
  protected readonly dailyRemaining = computed(() => {
    const d = this.daily();
    const { from } = this.dates();
    return d && d.from > from ? daysInRange(from, addDays(d.from, -1)) : 0;
  });
  protected readonly dailyPage = DAILY_PAGE_DAYS;
  /** Al volver de un día, Reportes conserva el periodo. */
  protected readonly returnParams = computed(() => {
    const p = this.params();
    return { periodo: p.get('periodo'), desde: p.get('desde'), hasta: p.get('hasta') };
  });

  protected isQuiet(d: DaySummaryDto): boolean {
    return !d.sales && !d.newOrders && !d.delivered && !d.cancelled;
  }

  protected channelRevenue(d: DaySummaryDto, c: OrderChannel): string {
    const row = d.byChannel.find((b) => b.channel === c);
    return row ? this.money(row.revenue) : '—';
  }

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly store = computed(() => this.stores.active());

  protected readonly period = computed<PeriodKey>(() => {
    const p = this.params().get('periodo');
    return isPeriodKey(p) ? p : DEFAULT_PERIOD;
  });

  /** Fechas pedidas; un rango propio inválido vuelve al periodo por defecto. */
  protected readonly dates = computed(() => {
    const today = todayInLaPaz();
    if (this.period() === 'rango') {
      const from = this.params().get('desde');
      const to = this.params().get('hasta');
      if (isIsoDay(from) && isIsoDay(to) && from <= to && daysInRange(from, to) <= MAX_REPORT_DAYS) return { from, to };
      return periodRange(DEFAULT_PERIOD as Exclude<PeriodKey, 'rango'>, today);
    }
    return periodRange(this.period() as Exclude<PeriodKey, 'rango'>, today);
  });

  // Formulario de «Otras fechas»: se aplica con el botón, no al escribir.
  protected readonly draftFrom = signal('');
  protected readonly draftTo = signal('');
  protected readonly draftError = computed(() => {
    const from = this.draftFrom();
    const to = this.draftTo();
    if (!isIsoDay(from) || !isIsoDay(to)) return 'Elige las dos fechas';
    if (from > to) return 'La fecha final no puede ser antes de la inicial';
    if (daysInRange(from, to) > MAX_REPORT_DAYS) return 'Elige un periodo de dos años como mucho';
    return null;
  });

  protected readonly report = signal<SalesReportDto | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly errorText = signal('');
  protected readonly downloading = signal(false);

  protected readonly figures = computed<Figure[]>(() => {
    const r = this.report();
    if (!r) return [];
    const against = 'el periodo anterior';
    const fig = (label: string, key: Exclude<keyof SalesTotalsDto, 'returns'>, format: (n: number) => string): Figure => ({
      label,
      value: format(r.totals[key]),
      change: changeText(r.totals[key], r.previous[key], against),
    });
    const list = [
      fig('Ingresos', 'revenue', this.money),
      fig('Pedidos pagados', 'orders', this.units),
      fig('Ticket medio', 'averageOrder', this.money),
      fig('Unidades vendidas', 'units', this.units),
    ];
    const p = r.profit;
    if (p.costedUnits || r.previousProfit.costedUnits) {
      list.splice(1, 0, {
        label: 'Ganancia',
        value: this.money(p.profit),
        change: r.previousProfit.costedUnits ? changeText(p.profit, r.previousProfit.profit, against) : null,
        note: p.revenue ? `Margen ${Math.round((p.profit / p.revenue) * 100)} % de lo cobrado` : undefined,
      });
    }
    const spent = r.expenses.total;
    if (spent || r.previousExpenses) {
      list.push({ label: 'Gastos', value: this.money(spent), change: r.previousExpenses ? changeText(spent, r.previousExpenses, against) : null });
      // Sin costos registrados no hay ganancia que restar: decir «te queda» sería mentira.
      if (p.costedUnits) {
        list.push({ label: 'Te queda', value: this.money(Math.round((p.profit - spent) * 100) / 100), change: null, note: 'Ganancia menos gastos' });
      }
    }
    return list;
  });

  /** Los ingresos ya llevan los cambios y devoluciones: aquí se dice cuánto pesaron. */
  protected readonly returnsText = computed(() => {
    const r = this.report()?.totals.returns;
    if (!r?.count) return null;
    const many = r.count === 1 ? '1 cambio o devolución' : `${r.count} cambios o devoluciones`;
    if (r.amount === 0) return `Hubo ${many} en este periodo, sin diferencia de dinero.`;
    return `Los ingresos incluyen ${many}: ${r.amount > 0 ? 'sumaron' : 'restaron'} ${this.money(Math.abs(r.amount))}.`;
  });

  protected readonly bars = computed<BarPoint[]>(() => {
    const r = this.report();
    if (!r) return [];
    return r.series.map((p, i) => ({
      label: axisLabel(p.period, r.granularity, i === 0),
      name: periodName(p.period, r.granularity),
      value: p.revenue,
      detail: `${p.orders} ${p.orders === 1 ? 'pedido' : 'pedidos'}`,
    }));
  });

  protected readonly topMax = computed(() => Math.max(0, ...(this.report()?.topProducts ?? []).map((p) => p.revenue)));

  protected readonly breakdowns = computed<Breakdown[]>(() => {
    const r = this.report();
    if (!r) return [];
    const total = r.totals.revenue;
    const rows = <K extends string | null>(items: SalesBreakdownDto<K>[], label: (key: K) => string) =>
      items.map((i) => ({ label: label(i.key), orders: i.orders, revenue: i.revenue, share: share(i.revenue, total) }));
    const list: Breakdown[] = [
      { heading: 'Por canal', icon: 'storefront', rows: rows(r.byChannel, (k) => CHANNEL_LABELS[k]) },
      { heading: 'Por forma de entrega', icon: 'local_shipping', rows: rows(r.byDelivery, (k) => k) },
      { heading: 'Por forma de pago', icon: 'account_balance_wallet', rows: rows(r.byPayment, paymentLabel) },
    ];
    if (r.byCity.length)
      list.push({
        heading: 'Ciudades de envío',
        icon: 'location_on',
        note: 'Solo pedidos con envío; las 8 con más ingresos.',
        rows: rows(r.byCity, (k) => k),
      });
    return list;
  });

  protected readonly customerShare = computed(() => {
    const c = this.report()?.customers;
    return c ? share(c.new, c.new + c.returning) : 0;
  });

  constructor() {
    effect(() => {
      const id = this.store()?.id;
      const { from, to } = this.dates();
      if (id) untracked(() => void this.load(id, from, to));
    });
    // El formulario de fechas arranca con el periodo que se está viendo.
    effect(() => {
      const { from, to } = this.dates();
      untracked(() => {
        this.draftFrom.set(from);
        this.draftTo.set(to);
      });
    });
  }

  protected async load(storeId: string, from: string, to: string): Promise<void> {
    this.state.set('loading');
    try {
      // Día a día: solo los últimos 10 días del periodo; el resto con «Ver días anteriores».
      const [report, daily] = await Promise.all([
        this.api.sales(storeId, from, to),
        this.api.daily(storeId, pageFrom(from, to), to),
      ]);
      const current = this.dates();
      if (this.store()?.id !== storeId || current.from !== from || current.to !== to) return;
      this.report.set(report);
      this.daily.set(daily);
      this.state.set('ready');
    } catch (error) {
      this.errorText.set(apiMessage(error, 'No se pudo cargar el reporte. Elige otro periodo o recarga la página'));
      this.state.set('error');
    }
  }

  /** Pide los 10 días anteriores a los ya cargados y los añade al final de la tabla. */
  protected async loadMoreDaily(): Promise<void> {
    const store = this.store();
    const current = this.daily();
    if (!store || !current || this.loadingMoreDaily()) return;
    const { from } = this.dates();
    const to = addDays(current.from, -1);
    if (to < from) return;
    this.loadingMoreDaily.set(true);
    try {
      const more = await this.api.daily(store.id, pageFrom(from, to), to);
      if (this.daily() !== current) return;
      const channels = ORDER_CHANNELS.filter((c) => current.channels.includes(c) || more.channels.includes(c));
      this.daily.set({ from: more.from, to: current.to, days: [...current.days, ...more.days], channels });
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudieron cargar más días. Vuelve a intentarlo'));
    } finally {
      this.loadingMoreDaily.set(false);
    }
  }

  protected setPeriod(key: PeriodKey): void {
    if (key === 'rango') {
      const { from, to } = this.dates();
      void this.navigate({ periodo: 'rango', desde: from, hasta: to });
      return;
    }
    void this.navigate({ periodo: key === DEFAULT_PERIOD ? null : key, desde: null, hasta: null });
  }

  protected applyRange(): void {
    if (this.draftError()) return;
    void this.navigate({ periodo: 'rango', desde: this.draftFrom(), hasta: this.draftTo() });
  }

  private navigate(queryParams: Record<string, string | null>) {
    return this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected async downloadDaily(): Promise<void> {
    const store = this.store();
    if (!store) return;
    const { from, to } = this.dates();
    this.downloadingDaily.set(true);
    try {
      await this.api.downloadDailyCsv(store.id, from, to, `dia-a-dia-${store.slug}-${from}-a-${to}.csv`);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo descargar el CSV. Vuelve a intentarlo'));
    } finally {
      this.downloadingDaily.set(false);
    }
  }

  protected async download(): Promise<void> {
    const store = this.store();
    if (!store) return;
    const { from, to } = this.dates();
    this.downloading.set(true);
    try {
      await this.api.downloadSalesCsv(store.id, from, to, `ventas-${store.slug}-${from}-a-${to}.csv`);
    } catch (error) {
      this.toast.error(apiMessage(error, 'No se pudo descargar el CSV. Vuelve a intentarlo'));
    } finally {
      this.downloading.set(false);
    }
  }
}
