import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { ORDER_STATUS_LABELS, formatOrderNumber, whatsappLink, type OrderView, type PlanNoticeDto, type StoreHomeDto } from '@o-stores/contracts';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../core/auth.service';
import { formatDateTime, formatLongDate } from '../../core/dates';
import { ROLE_ICONS, ROLE_LABELS } from '../../core/roles';
import { formatMoney } from '../../core/money';
import { onOrderNews } from '../../core/order-alerts.service';
import { StoresService } from '../../core/stores.service';
import { PlansApi } from '../../platform/plans-api';
import { OS_UI } from '../../ui/ui';
import { STATUS_TONES } from '../orders/orders-api';
import { OsBarChart, type BarPoint } from '../reports/bar-chart';
import { axisLabel, periodName } from '../reports/report-dates';
import { ReportsApi } from '../reports/reports-api';
import { changeText } from '../reports/report-format';

interface Task {
  icon: string;
  text: string;
  action: string;
  view: OrderView;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Inicio de una tienda: lo que espera al equipo (pedidos por revisar, preparar
 * o entregar), los últimos pedidos y el stock bajo. El dueño ve además las
 * ventas de hoy y de la semana, y lo que le falta configurar para vender.
 */
@Component({
  selector: 'os-home-page',
  imports: [MatButtonModule, MatIconModule, RouterLink, OS_UI, OsBarChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
})
export class HomePage {
  private readonly api = inject(ReportsApi);
  private readonly stores = inject(StoresService);
  private readonly auth = inject(AuthService);
  private readonly plans = inject(PlansApi);

  protected readonly store = computed(() => this.stores.active());
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly roleIcons = ROLE_ICONS;
  protected readonly role = computed(() => {
    const s = this.store();
    return s ? this.auth.roleIn(s.id) : null;
  });
  /** Nombre de pila de la cuenta (Google lo da); si no, lo que va antes de la @ del correo. */
  protected readonly userName = computed(() => {
    const me = this.auth.me();
    const name = me?.name?.trim().split(/\s+/)[0];
    if (name) return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    return me?.email?.split('@')[0] ?? '';
  });
  protected readonly home = signal<StoreHomeDto | null>(null);
  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');

  protected readonly money = (n: number) => formatMoney(n, 'BOB');
  protected readonly when = formatDateTime;
  protected readonly orderNumber = formatOrderNumber;
  protected readonly statusLabels = ORDER_STATUS_LABELS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly plural = plural;

  protected readonly tasks = computed<Task[]>(() => {
    const a = this.home()?.attention;
    if (!a) return [];
    const tasks: Task[] = [];
    if (a.toReview)
      tasks.push({
        icon: 'receipt',
        text: `${plural(a.toReview, 'comprobante', 'comprobantes')} de pago por revisar`,
        action: 'Revisar',
        view: 'to_collect',
      });
    if (a.toPrepare)
      tasks.push({
        icon: 'package_2',
        text: `${plural(a.toPrepare, 'pedido pagado', 'pedidos pagados')} por preparar`,
        action: 'Preparar',
        view: 'to_prepare',
      });
    if (a.toDeliver)
      tasks.push({
        icon: 'local_shipping',
        text: `${plural(a.toDeliver, 'pedido listo o enviado', 'pedidos listos o enviados')} sin marcar como entregado`,
        action: 'Ver',
        view: 'to_deliver',
      });
    if (a.expiringSoon)
      tasks.push({
        icon: 'schedule',
        text: `${plural(a.expiringSoon, 'pedido sin pagar se cancela', 'pedidos sin pagar se cancelan')} solo en menos de 6 horas`,
        action: 'Escribirles',
        view: 'expiring',
      });
    return tasks;
  });

  /** Lo que le falta a la tienda para vender; solo lo ve el dueño (quien recibe las ventas). */
  protected readonly setup = computed(() => {
    const h = this.home();
    if (!h?.sales) return [];
    const missing: { text: string; link: string[] }[] = [];
    if (!h.setup.hasPublishedProducts) missing.push({ text: 'Publica tu primer producto', link: ['productos'] });
    if (!h.setup.hasDeliveryMethods) missing.push({ text: 'Crea una forma de entrega', link: ['entregas', 'nueva'] });
    if (!h.setup.hasPaymentQr) missing.push({ text: 'Sube el QR de tu banco para cobrar', link: ['pagos'] });
    return missing;
  });

  protected readonly weekChange = computed(() => {
    const s = this.home()?.sales;
    return s ? changeText(s.week.revenue, s.previousWeek.revenue, 'la semana anterior') : null;
  });

  protected readonly weekBars = computed<BarPoint[]>(() =>
    (this.home()?.sales?.days ?? []).map((d) => ({
      label: axisLabel(d.period, 'weekday', false),
      name: periodName(d.period, 'day'),
      value: d.revenue,
      detail: plural(d.orders, 'pedido', 'pedidos'),
    })),
  );

  /** Plan vencido con la plataforma: solo lo ve el dueño (a Oscar se lo dice Plataforma › Tiendas). */
  protected readonly planNotice = signal<PlanNoticeDto | null>(null);
  protected readonly longDay = formatLongDate;
  protected readonly planLink = computed(() => {
    const p = this.planNotice();
    return p ? whatsappLink(p.whatsapp, `Hola, quiero renovar el plan ${p.name} de ${this.store()?.name ?? 'mi tienda'}.`) : null;
  });

  constructor() {
    const storeId = computed(() => this.store()?.id ?? null);
    effect(() => {
      const id = storeId();
      if (id)
        untracked(() => {
          void this.load(id);
          void this.loadPlan(id);
        });
    });
    onOrderNews(() => {
      const id = storeId();
      if (id) void this.load(id, true);
    });
  }

  private async loadPlan(storeId: string): Promise<void> {
    this.planNotice.set(null);
    if (this.role() !== 'store_owner') return;
    try {
      const notice = await this.plans.notice(storeId);
      if (this.store()?.id === storeId) this.planNotice.set(notice);
    } catch {
      // Es solo un aviso: si no se puede saber, el Inicio sigue igual.
    }
  }

  /** `quiet`: se actualiza sin tapar lo que se está viendo; si falla, se queda como estaba. */
  protected async load(storeId: string, quiet = false): Promise<void> {
    if (!quiet) this.state.set('loading');
    try {
      const home = await this.api.home(storeId);
      if (this.store()?.id !== storeId) return;
      this.home.set(home);
      this.state.set('ready');
    } catch {
      if (!quiet) this.state.set('error');
    }
  }
}
