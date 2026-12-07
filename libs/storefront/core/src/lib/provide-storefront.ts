import { isPlatformServer } from '@angular/common';
import {
  provideHttpClient,
  withFetch,
  withInterceptors,
  type HttpInterceptorFn,
} from '@angular/common/http';
import {
  PLATFORM_ID,
  inject,
  provideAppInitializer,
  provideEnvironmentInitializer,
  type EnvironmentProviders,
  type Provider,
} from '@angular/core';
import { Router, TitleStrategy } from '@angular/router';
import { Seo, SeoTitleStrategy } from './seo';
import { STOREFRONT_CONFIG, StoreContext, type StorefrontConfig } from './store-context';

/**
 * En el servidor (SSR) no hay "dominio actual": las rutas /api se completan con
 * la URL de la API. En el navegador van tal cual (proxy en desarrollo, mismo
 * dominio en producción).
 */
const serverApiUrl: HttpInterceptorFn = (req, next) => {
  if (!isPlatformServer(inject(PLATFORM_ID)) || !req.url.startsWith('/api/')) return next(req);
  const base = inject(STOREFRONT_CONFIG).serverApiUrl ?? 'http://localhost:3000';
  return next(req.clone({ url: `${base.replace(/\/$/, '')}${req.url}` }));
};

/**
 * Todo lo común de una tienda pública: HTTP, la tienda según el dominio (antes
 * de pintar nada) y la configuración. Cada app lo añade en su app.config.ts.
 */
export function provideStorefront(config: StorefrontConfig): (Provider | EnvironmentProviders)[] {
  return [
    { provide: STOREFRONT_CONFIG, useValue: config },
    provideHttpClient(withFetch(), withInterceptors([serverApiUrl])),
    provideAppInitializer(() => inject(StoreContext).load()),
    // Título, descripción y canónica de cada página (buscadores y enlaces compartidos).
    provideEnvironmentInitializer(() => inject(Seo).watch(inject(Router))),
    { provide: TitleStrategy, useClass: SeoTitleStrategy },
  ];
}
