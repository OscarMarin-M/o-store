import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { OrderAttentionDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

/** Cada cuánto, como mucho, se vuelve a contar lo pendiente sin que nadie lo pida. */
const EVERY_MS = 30_000;

/**
 * Pedidos que esperan algo del equipo (comprobantes por revisar, pagados por
 * preparar): el número junto a «Pedidos» en el menú. Quien cambia un pedido
 * llama a `refresh(storeId, true)` para que se actualice al momento.
 */
@Injectable({ providedIn: 'root' })
export class AttentionService {
  private readonly http = inject(HttpClient);
  private readonly counts = signal<OrderAttentionDto | null>(null);
  private storeId: string | null = null;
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

  clear(): void {
    this.counts.set(null);
    this.storeId = null;
  }

  async refresh(storeId: string, force = false): Promise<void> {
    if (!force && storeId === this.storeId && Date.now() - this.at < EVERY_MS) return;
    if (storeId !== this.storeId) this.counts.set(null);
    this.storeId = storeId;
    this.at = Date.now();
    try {
      const counts = await firstValueFrom(this.http.get<OrderAttentionDto>(`/api/stores/${storeId}/orders/attention`));
      if (this.storeId === storeId) this.counts.set(counts);
    } catch {
      // Sin el número no pasa nada: el menú funciona igual.
    }
  }
}
