import { Injectable, inject } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import type { ProductCardDto } from '@o-stores/contracts';

/** Lo que una lista ya tenía cargado al salir de ella. */
export interface ListSnapshot {
  key: string;
  items: ProductCardDto[];
  next: string | null;
  scrollY: number;
}

/**
 * Memoria de navegación de la tienda (solo en el navegador).
 * Al volver atrás desde una ficha, la lista reaparece con todo lo que ya
 * se había cargado y en el mismo punto, en vez de empezar desde arriba.
 */
@Injectable({ providedIn: 'root' })
export class NavigationMemory {
  private readonly router = inject(Router);
  private readonly lists = new Map<string, ListSnapshot>();
  /** Última página mostrada (mientras se abre otra, es de la que se viene). */
  private current: string | null = null;
  /** Scroll de la página que se deja, tomado antes de que la nueva lo cambie. */
  private leftAt = 0;

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart && typeof window !== 'undefined') this.leftAt = window.scrollY;
      if (e instanceof NavigationEnd) this.current = e.urlAfterRedirects;
    });
  }

  /**
   * Ruta (sin `?`) desde la que se llegó a la página que se está abriendo; null si se
   * entró directo. Llamarla al construir la página, antes de que termine la navegación.
   */
  cameFrom(): string | null {
    return this.current?.split(/[?#]/)[0] ?? null;
  }

  /** Guarda la lista que se deja, con el scroll que tenía. */
  save(list: Omit<ListSnapshot, 'scrollY'>): void {
    const snapshot = { ...list, scrollY: this.leftAt };
    this.lists.delete(snapshot.key);
    this.lists.set(snapshot.key, snapshot);
    if (this.lists.size > 10) this.lists.delete(this.lists.keys().next().value as string);
  }

  /** Devuelve lo guardado solo si se llega con «atrás» o «adelante» del navegador. */
  restore(key: string): ListSnapshot | null {
    if (this.router.currentNavigation()?.trigger !== 'popstate') return null;
    const list = this.lists.get(key);
    return list?.items.length ? list : null;
  }
}
