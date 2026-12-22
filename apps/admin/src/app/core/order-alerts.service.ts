import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { formatOrderNumber, type OrderNewsDto } from '@o-stores/contracts';
import { formatMoney } from './money';
import { AdminTitleStrategy } from './title.strategy';
import { ToastService } from './toast.service';

const SOUND_KEY = 'os:order-sound';
/** Lo último que ya sonó en este navegador: con dos pestañas abiertas, suena una vez. */
const HEARD_KEY = 'os:orders-heard';
const HEARD_MAX = 40;
/** Un pedido nuevo se queda más que un «Guardado»: hay que leerlo y decidir si abrirlo. */
const TOAST_MS = 15_000;

/**
 * Avisa de lo que hacen los clientes (pedido nuevo, comprobante enviado) mientras el admin
 * está abierto: un sonido, el título de la pestaña si no se está mirando y un aviso con el
 * enlace al pedido. Quién lo descubre es `AttentionService`.
 */
@Injectable({ providedIn: 'root' })
export class OrderAlerts {
  private readonly document = inject(DOCUMENT);
  private readonly toasts = inject(ToastService);
  private readonly title = inject(AdminTitleStrategy);
  private readonly soundOn = signal(read(SOUND_KEY) !== 'off');
  private readonly count = signal(0);
  private context: AudioContext | null = null;
  /** Lo que llegó con la pestaña oculta: se muestra al volver. */
  private unseen: { storeId: string; news: OrderNewsDto[] } | null = null;

  /** Si los avisos suenan (se recuerda en este navegador). */
  readonly sound = this.soundOn.asReadonly();
  /** Sube con cada novedad: las pantallas con pedidos se vuelven a cargar (`onOrderNews`). */
  readonly arrived = this.count.asReadonly();

  constructor() {
    // Vive lo que dura la aplicación, igual que este servicio.
    this.document.addEventListener('visibilitychange', () => {
      if (!this.document.hidden) this.show();
    });
  }

  toggleSound(): void {
    this.soundOn.update((on) => !on);
    write(SOUND_KEY, this.soundOn() ? 'on' : 'off');
    // Al activarlo se oye cómo suena.
    if (this.soundOn() && canPlay()) this.chime();
  }

  announce(storeId: string, news: OrderNewsDto[]): void {
    if (!news.length) return;
    const before = this.unseen?.storeId === storeId ? this.unseen.news : [];
    this.unseen = { storeId, news: [...before, ...news] };
    this.count.update((n) => n + 1);
    if (this.soundOn() && canPlay() && !this.alreadyHeard(news)) this.chime();
    if (this.document.hidden) this.title.setNotice(newsTitle(this.unseen.news));
    else this.show();
  }

  /** Al cambiar de tienda o salir: lo que faltaba por mostrar ya no viene al caso. */
  clear(): void {
    this.unseen = null;
    this.title.setNotice(null);
  }

  private show(): void {
    this.title.setNotice(null);
    if (!this.unseen) return;
    const { storeId, news } = this.unseen;
    this.unseen = null;
    const orders = new Set(news.map((n) => n.orderId));
    this.toasts.info(
      newsText(news),
      orders.size === 1
        ? { label: 'Ver pedido', commands: ['/tienda', storeId, 'pedidos', news[0].orderId] }
        : { label: 'Ver pedidos', commands: ['/tienda', storeId, 'pedidos'] },
      TOAST_MS,
    );
  }

  /** Lo anota como oído y dice si otra pestaña ya lo había hecho sonar. */
  private alreadyHeard(news: OrderNewsDto[]): boolean {
    const heard = (read(HEARD_KEY) ?? '').split(',').filter(Boolean);
    const fresh = news.filter((n) => !heard.includes(n.id));
    write(HEARD_KEY, [...heard, ...fresh.map((n) => n.id)].slice(-HEARD_MAX).join(','));
    return fresh.length === 0;
  }

  /** Dos notas suaves, hechas en el momento (sin archivo de audio). */
  private chime(): void {
    const context = (this.context ??= new AudioContext());
    void context.resume().then(() => {
      const start = context.currentTime + 0.02;
      for (const [frequency, at] of [[659.25, 0], [987.77, 0.14]]) {
        const tone = context.createOscillator();
        const volume = context.createGain();
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(0, start + at);
        volume.gain.linearRampToValueAtTime(0.18, start + at + 0.02);
        volume.gain.exponentialRampToValueAtTime(0.001, start + at + 0.5);
        tone.connect(volume).connect(context.destination);
        tone.start(start + at);
        tone.stop(start + at + 0.52);
      }
    }, () => undefined);
  }
}

/**
 * El navegador solo deja sonar una página que ya se usó. Si aún no, se calla: programarlo
 * igual haría que sonara tarde, con el primer clic.
 */
function canPlay(): boolean {
  return typeof AudioContext !== 'undefined' && navigator.userActivation?.hasBeenActive !== false;
}

/** Vuelve a cargar una pantalla cuando llega una novedad de pedidos. Usar en el constructor. */
export function onOrderNews(run: () => void): void {
  const alerts = inject(OrderAlerts);
  let last = untracked(alerts.arrived);
  effect(() => {
    const now = alerts.arrived();
    if (now === last) return;
    last = now;
    untracked(run);
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «Pedido nuevo #0042: Lucía Mamani, Bs 240,00». Con varias novedades, cuántas de cada una. */
export function newsText(news: readonly OrderNewsDto[]): string {
  if (news.length === 1) {
    const [n] = news;
    return n.kind === 'order'
      ? `Pedido nuevo ${formatOrderNumber(n.number)}: ${n.customerName}, ${formatMoney(n.total, 'BOB')}`
      : `${n.customerName} envió el comprobante del pedido ${formatOrderNumber(n.number)}`;
  }
  return summary(news);
}

/** Versión corta para el título de la pestaña. */
export function newsTitle(news: readonly OrderNewsDto[]): string {
  if (news.length > 1) return summary(news);
  return `${news[0].kind === 'order' ? 'Pedido nuevo' : 'Comprobante del pedido'} ${formatOrderNumber(news[0].number)}`;
}

function summary(news: readonly OrderNewsDto[]): string {
  const orders = news.filter((n) => n.kind === 'order').length;
  const proofs = news.length - orders;
  return [
    orders ? plural(orders, 'pedido nuevo', 'pedidos nuevos') : '',
    proofs ? plural(proofs, 'comprobante por revisar', 'comprobantes por revisar') : '',
  ]
    .filter(Boolean)
    .join(' y ');
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Sin almacenamiento dura solo esta visita.
  }
}
