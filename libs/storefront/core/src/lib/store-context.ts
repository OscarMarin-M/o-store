import { DOCUMENT, isPlatformServer } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import {
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  REQUEST,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { PublicStoreDto } from '@o-stores/contracts';
import { firstValueFrom } from 'rxjs';

export interface StorefrontConfig {
  /**
   * Host con el que se busca la tienda cuando se entra por localhost (desarrollo).
   * Ej.: 'poleras.localhost', el subdominio de la plataforma en desarrollo.
   */
  fallbackHost: string;
  /** URL de la API para las peticiones hechas en el servidor (SSR). */
  serverApiUrl?: string;
}

export const STOREFRONT_CONFIG = new InjectionToken<StorefrontConfig>('STOREFRONT_CONFIG');

/**
 * La tienda que se está mostrando, según el dominio por el que se entra: la API
 * la resuelve (dominio propio verificado o subdominio de la plataforma). Pone
 * sus colores como variables CSS para que el tema de cada app los use.
 */
@Injectable({ providedIn: 'root' })
export class StoreContext {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly config = inject(STOREFRONT_CONFIG);
  private readonly request = inject(REQUEST, { optional: true });
  private readonly server = isPlatformServer(inject(PLATFORM_ID));

  readonly store = signal<PublicStoreDto | null>(null);
  readonly status = signal<'loading' | 'ready' | 'missing' | 'error'>('loading');
  /** Id de la tienda; vacío mientras carga (las páginas se muestran con la tienda lista). */
  readonly id = computed(() => this.store()?.id ?? '');

  async load(): Promise<void> {
    const params = new HttpParams().set('host', this.host());
    try {
      const store = await firstValueFrom(this.http.get<PublicStoreDto>('/api/public/stores/resolve', { params }));
      this.store.set(store);
      this.applyTheme(store);
      this.status.set('ready');
    } catch (error) {
      this.status.set(error instanceof HttpErrorResponse && error.status === 404 ? 'missing' : 'error');
    }
  }

  /** Dominio por el que se entró, sin puerto; localhost usa el de respaldo. */
  private host(): string {
    const raw = this.server
      ? (this.request?.headers.get('x-forwarded-host') ?? this.request?.headers.get('host') ?? '')
      : this.document.location.host;
    const host = raw.split(',')[0].trim().replace(/:\d+$/, '').toLowerCase();
    return !host || host === 'localhost' || host === '127.0.0.1' ? this.config.fallbackHost : host;
  }

  /** Colores de la tienda (los elige el dueño en el admin) como variables CSS. */
  private applyTheme(store: PublicStoreDto): void {
    const root = this.document.documentElement;
    root.style.setProperty('--sf-store-color', store.colorPrimary);
    root.style.setProperty('--sf-store-color-2', store.colorAccent);
    root.style.setProperty('--sf-on-store-color', readableOn(store.colorPrimary));
    // El logo como máscara CSS: la tienda lo pinta del color que quiera (tema claro u oscuro).
    if (store.logoUrl) root.style.setProperty('--sf-logo', `url("${store.logoUrl}")`);
    this.document.title = store.name;
    this.setFavicon(store.iconUrl ?? store.logoUrl);
  }

  /** Icono de la pestaña: el de la tienda o, si no tiene, su logo. */
  private setFavicon(url: string | null): void {
    if (!url) return;
    let link = this.document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = this.document.createElement('link');
      link.rel = 'icon';
      this.document.head.appendChild(link);
    }
    link.href = url;
    link.type = url.endsWith('.png') ? 'image/png' : '';
  }
}

/** Luminancia relativa (WCAG) de un color #rrggbb. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Texto sobre un color: blanco o casi negro, el que más contrasta. */
export function readableOn(hex: string): string {
  const bg = luminance(hex);
  return contrast(bg, luminance('#ffffff')) >= contrast(bg, luminance('#111111')) ? '#ffffff' : '#111111';
}
