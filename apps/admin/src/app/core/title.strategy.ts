import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { TitleStrategy, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { StoresService } from './stores.service';

/**
 * Título de la pestaña: «página · tienda · O-stores». Con varias pestañas abiertas
 * (un pedido, la lista de productos…) se distinguen sin entrar. Las pantallas de
 * detalle pueden poner su propio nombre con `setPage` («Pedido #0007»). Delante va
 * cuántos pedidos esperan algo, y una novedad ocupa el lugar de la página hasta verla.
 */
@Injectable({ providedIn: 'root' })
export class AdminTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly stores = inject(StoresService);
  private page: string | null = null;
  private storeId: string | null = null;
  private notice: string | null = null;
  private count = 0;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.page = this.buildTitle(snapshot) ?? null;
    this.storeId = findParam(snapshot.root, 'storeId');
    this.apply();
  }

  /** Nombre propio de la pantalla actual (el producto, el número de pedido…). */
  setPage(page: string): void {
    this.page = page;
    this.apply();
  }

  /** Novedad que se lee en la pestaña mientras no se mira («Pedido nuevo #0042»); null la quita. */
  setNotice(notice: string | null): void {
    if (notice === this.notice) return;
    this.notice = notice;
    this.apply();
  }

  /** Pedidos que esperan algo del equipo: el mismo número que lleva «Pedidos» en el menú. */
  setCount(count: number): void {
    if (count === this.count) return;
    this.count = count;
    this.apply();
  }

  /** Vuelve a escribir el título (p. ej. cuando llegan las tiendas). */
  apply(): void {
    const store = this.storeId ? this.stores.stores().find((s) => s.id === this.storeId)?.name : null;
    const text = [this.notice ?? this.page, store, 'O-stores'].filter(Boolean).join(' · ');
    this.title.setTitle(this.count ? `(${this.count}) ${text}` : text);
  }
}

function findParam(route: ActivatedRouteSnapshot, name: string): string | null {
  return route.paramMap.get(name) ?? (route.firstChild ? findParam(route.firstChild, name) : null);
}
