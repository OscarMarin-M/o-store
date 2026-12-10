import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { OrderAttentionDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';
import { AssistantApi } from '../store/whatsapp/assistant-api';

/** Qué cuenta el menú según lo que ve el rol en la tienda activa. */
export interface AttentionScope {
  orders: boolean;
  whatsapp: boolean;
}

/** Cada cuánto, como mucho, se vuelve a contar lo pendiente sin que nadie lo pida. */
const EVERY_MS = 30_000;

/**
 * Pedidos que esperan algo del equipo (comprobantes por revisar, pagados por
 * preparar) y conversaciones de WhatsApp por atender: los números junto a
 * «Pedidos» y «Bandeja» en el menú. Quien cambia un pedido llama a
 * `refresh(storeId, true)`; la bandeja informa su cuenta con `setWhatsapp`.
 */
@Injectable({ providedIn: 'root' })
export class AttentionService {
  private readonly http = inject(HttpClient);
  private readonly assistant = inject(AssistantApi);
  private readonly counts = signal<OrderAttentionDto | null>(null);
  /** Conversaciones por atender en la Bandeja de WhatsApp. */
  readonly whatsapp = signal(0);
  private storeId: string | null = null;
  private scope: AttentionScope = { orders: true, whatsapp: false };
  private at = 0;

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
    this.storeId = null;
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
    }
    this.storeId = storeId;
    this.at = Date.now();
    const { orders, whatsapp } = this.scope;
    await Promise.all([
      orders
        ? firstValueFrom(this.http.get<OrderAttentionDto>(`/api/stores/${storeId}/orders/attention`))
            .then((counts) => this.storeId === storeId && this.counts.set(counts))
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
}
