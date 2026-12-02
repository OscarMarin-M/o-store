import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { StoreContext } from './store-context';

export interface SavedOrder {
  number: number;
  token: string;
  createdAt: string;
}

/**
 * Los pedidos de un invitado en este navegador: el enlace privado de cada uno,
 * para volver a verlo sin cuenta.
 */
@Injectable({ providedIn: 'root' })
export class MyOrders {
  private readonly context = inject(StoreContext);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  list(): SavedOrder[] {
    if (!this.browser) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(this.key()) ?? '[]') as SavedOrder[];
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  save(order: SavedOrder): void {
    if (!this.browser) return;
    const list = [order, ...this.list().filter((o) => o.token !== order.token)].slice(0, 20);
    localStorage.setItem(this.key(), JSON.stringify(list));
  }

  private key(): string {
    return `o-stores:orders:${this.context.id()}`;
  }
}
