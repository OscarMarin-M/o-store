import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { StoreContext } from './store-context';

export interface SavedOrder {
  number: number;
  token: string;
  createdAt: string;
}

/** Cuántos pedidos recuerda un navegador (los más recientes). */
const MAX_SAVED = 20;

/**
 * Los pedidos de un invitado en este navegador: el enlace privado de cada uno,
 * para volver a verlos sin cuenta. Se guardan al comprar y al abrir el enlace de
 * un pedido (así aparecen también en otro celular).
 *
 * `orders` empieza vacío y se llena con `load()` cuando la app ya está en el
 * navegador: leerlo antes haría que el HTML del servidor no coincida.
 */
@Injectable({ providedIn: 'root' })
export class MyOrders {
  private readonly context = inject(StoreContext);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly saved = signal<SavedOrder[]>([]);

  /** Pedidos guardados, del más reciente al más antiguo. */
  readonly orders = this.saved.asReadonly();

  load(): void {
    this.saved.set(this.read());
  }

  /** Guarda (o actualiza) un pedido. */
  save(order: SavedOrder): void {
    if (!this.browser) return;
    this.write([order, ...this.read().filter((o) => o.token !== order.token)]);
  }

  /** Guarda un pedido solo si no estaba (al abrir su enlace). */
  remember(order: SavedOrder): void {
    if (!this.browser || this.read().some((o) => o.token === order.token)) return;
    this.save(order);
  }

  remove(tokens: string[]): void {
    if (!this.browser || !tokens.length) return;
    this.write(this.read().filter((o) => !tokens.includes(o.token)));
  }

  private read(): SavedOrder[] {
    if (!this.browser) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(this.key()) ?? '[]') as SavedOrder[];
      return Array.isArray(raw) ? raw.filter((o) => typeof o?.token === 'string') : [];
    } catch {
      return [];
    }
  }

  private write(list: SavedOrder[]): void {
    const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_SAVED);
    localStorage.setItem(this.key(), JSON.stringify(sorted));
    this.saved.set(sorted);
  }

  private key(): string {
    return `o-stores:orders:${this.context.id()}`;
  }
}
