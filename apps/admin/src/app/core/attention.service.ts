import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { OrderAttentionDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { AssistantApi } from '../store/whatsapp/assistant-api';
import { OrderAlerts } from './order-alerts.service';

/** Qué cuenta el menú según lo que ve el rol en la tienda activa. */
export interface AttentionScope {
  orders: boolean;
  whatsapp: boolean;
}

/** Cada cuánto se mira si hay pedidos nuevos, y cada cuánto, como mucho, se recuenta al navegar. */
const EVERY_MS = 30_000;
/** Al volver a la pestaña se mira en el momento, salvo que se acabe de mirar. */
const RETURN_MS = 5_000;

/**
 * Pedidos que esperan algo del equipo (comprobantes por revisar, pagados por
 * preparar) y conversaciones de WhatsApp por atender: los números junto a
 * «Pedidos» y «Bandeja» en el menú. Con `watch()` los pedidos se miran solos y lo que
 * hacen los clientes se avisa (`OrderAlerts`). Quien cambia un pedido llama a
 * `refresh(storeId, true)`; la bandeja informa su cuenta con `setWhatsapp`.
 */
@Injectable({ providedIn: 'root' })
export class AttentionService {
  private readonly http = inject(HttpClient);
  private readonly assistant = inject(AssistantApi);
  private readonly alerts = inject(OrderAlerts);
  private readonly counts = signal<OrderAttentionDto | null>(null);
  /** Conversaciones por atender en la Bandeja de WhatsApp. */
  readonly whatsapp = signal(0);
  private storeId: string | null = null;
  private scope: AttentionScope = { orders: true, whatsapp: false };
  private at = 0;
  /** Última cuenta de pedidos: cuándo se pidió y qué hora tenía la API. */
  private ordersAt = 0;
  private checkedAt: string | null = null;
  /** Novedades ya vistas: la API repite las de los últimos minutos. */
  private readonly known = new Set<string>();

  readonly total = computed(() => {
    const a = this.counts();
    return a ? a.toReview + a.toPrepare : 0;
  });

  readonly title = computed(() => {
    const a = this.counts();
    if (!a) return '';
    return [
      a.toReview ? `${a.toReview} ${a.toReview === 1 ? 'comprobante' : 'comprobantes'} por revisar` : '',
      a.toPrepare ? `${a.toPrepare} por preparar` : '',
    ]
      .filter(Boolean)
      .join(', ');
  });

  /** Algo espera al equipo (para el punto del botón de menú en móvil). */
  readonly any = computed(() => this.total() > 0 || this.whatsapp() > 0);

  clear(): void {
    this.counts.set(null);
    this.whatsapp.set(0);
    this.forStore(null);
  }

  /**
   * Mira los pedidos cada poco mientras el admin está abierto, también con la pestaña
   * oculta: es cuando más falta hace el aviso. Devuelve cómo dejar de hacerlo.
   */
  watch(): () => void {
    const look = (minAge: number) => {
      const id = this.storeId;
      if (!id || !this.scope.orders || Date.now() - this.ordersAt < minAge) return;
      // Un fallo suelto (sin red, API reiniciándose) se arregla solo en la próxima vuelta.
      void this.countOrders(id).catch(() => undefined);
    };
    const onReturn = () => {
      if (!document.hidden) look(RETURN_MS);
    };
    // La mitad del plazo: si se contó al navegar hace nada, esta vuelta se salta.
    const timer = setInterval(() => look(EVERY_MS / 2), EVERY_MS);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      this.clear();
    };
  }

  /** La bandeja ya pidió su resumen: se reutiliza sin otra petición. */
  setWhatsapp(storeId: string, count: number): void {
    if (storeId === this.storeId) this.whatsapp.set(count);
  }

  async refresh(storeId: string, force = false, scope?: AttentionScope): Promise<void> {
    // Si cambia lo que ve el rol (p. ej. se activó Ota), se cuenta de nuevo al momento.
    const changed = Boolean(scope && (scope.orders !== this.scope.orders || scope.whatsapp !== this.scope.whatsapp));
    if (scope) this.scope = scope;
    if (!force && !changed && storeId === this.storeId && Date.now() - this.at < EVERY_MS) return;
    if (storeId !== this.storeId) {
      this.counts.set(null);
      this.whatsapp.set(0);
      this.forStore(storeId);
    }
    this.at = Date.now();
    const { orders, whatsapp } = this.scope;
    await Promise.all([
      orders
        ? this.countOrders(storeId)
            // Sin el número no pasa nada: el menú funciona igual.
            .catch(() => undefined)
        : this.counts.set(null),
      whatsapp
        ? this.assistant
            .summary(storeId)
            .then((s) => this.storeId === storeId && this.whatsapp.set(s.attention))
            // Si Ota no responde, la bandeja lo dice al abrirla.
            .catch(() => undefined)
        : this.whatsapp.set(0),
    ]);
  }

  private forStore(storeId: string | null): void {
    this.storeId = storeId;
    this.ordersAt = 0;
    this.checkedAt = null;
    this.alerts.clear();
  }

  private async countOrders(storeId: string): Promise<void> {
    this.ordersAt = Date.now();
    const since = this.checkedAt;
    const counts = await firstValueFrom(
      this.http.get<OrderAttentionDto>(`/api/stores/${storeId}/orders/attention`, { params: since ? { since } : {} }),
    );
    if (this.storeId !== storeId) return;
    this.counts.set(counts);
    // La primera vez no se avisa de nada: lo que ya estaba se ve en Inicio y en el menú.
    const first = this.checkedAt === null;
    this.checkedAt = counts.checkedAt;
    const news = counts.news.filter((n) => !this.known.has(n.id));
    for (const n of news) this.known.add(n.id);
    if (!first) this.alerts.announce(storeId, news);
  }
}
