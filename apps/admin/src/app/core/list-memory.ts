import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router, type Params } from '@angular/router';
import { filter } from 'rxjs';

/** Listas cuya búsqueda, filtros y página se recuerdan al volver de un detalle. */
const LIST_PATH = /^\/tienda\/[^/]+\/(productos|pedidos|clientes|entregas|guias-de-tallas|categorias)$/;
const KEY = 'os:lists';

/**
 * Recuerda con qué filtros se vio cada lista, para que «Volver a pedidos» lleve a
 * la misma búsqueda y página, no a la lista limpia. Dura lo que la pestaña
 * (sessionStorage): sobrevive a recargar.
 */
@Injectable({ providedIn: 'root' })
export class ListMemory {
  private readonly router = inject(Router);
  private readonly lists = new Map<string, Params>(read());

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe((e) => {
      const tree = this.router.parseUrl(e.urlAfterRedirects);
      const path = '/' + (tree.root.children['primary']?.segments.map((s) => s.path).join('/') ?? '');
      if (!LIST_PATH.test(path)) return;
      this.lists.set(path, tree.queryParams);
      try {
        sessionStorage.setItem(KEY, JSON.stringify([...this.lists]));
      } catch {
        // Sin sessionStorage solo se pierde la comodidad.
      }
    });
  }

  /** Filtros con que se vio la lista (para `[queryParams]` del enlace de volver). */
  query(path: string): Params {
    return this.lists.get(path) ?? {};
  }
}

function read(): [string, Params][] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}
