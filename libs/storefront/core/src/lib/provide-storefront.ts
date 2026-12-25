import { DOCUMENT, isPlatformServer } from '@angular/common';
import {
  HTTP_TRANSFER_CACHE_ORIGIN_MAP,
  provideHttpClient,
  withFetch,
  withInterceptors,
  type HttpInterceptorFn,
} from '@angular/common/http';
import {
  PLATFORM_ID,
  REQUEST,
  inject,
  provideAppInitializer,
  provideEnvironmentInitializer,
  type EnvironmentProviders,
  type Provider,
} from '@angular/core';
import { TitleStrategy } from '@angular/router';
import { Seo, SeoTitleStrategy } from './seo';
import { STOREFRONT_CONFIG, StoreContext, type StorefrontConfig } from './store-context';

const serverApi = () => (inject(STOREFRONT_CONFIG).serverApiUrl ?? 'http://localhost:3000').replace(/\/$/, '');

/**
 * En el servidor (SSR) no hay "dominio actual": las rutas /api se completan con
 * la URL de la API. En el navegador, con el dominio de la tienda (proxy en desarrollo,
 * mismo dominio en producción), escrito entero para que coincida con `provideStorefrontServer`.
 */
const apiUrl: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const base = isPlatformServer(inject(PLATFORM_ID)) ? serverApi() : inject(DOCUMENT).location.origin;
  return next(req.clone({ url: base + req.url }));
};

/**
 * Solo en `app.config.server.ts`. Los datos que pide el servidor viajan en la página, apuntados
 * con su dirección; el servidor usa la interna de la API y el navegador la de la tienda, así que
 * se traduce una en otra. Sin esto el navegador los pide otra vez y redibuja la página, y un toque
 * dado antes de que termine de cargar se pierde.
 */
export function provideStorefrontServer(): Provider[] {
  return [
    {
      provide: HTTP_TRANSFER_CACHE_ORIGIN_MAP,
      useFactory: () => {
        const request = inject(REQUEST, { optional: true });
        if (!request) return {};
        const url = new URL(request.url);
        // Con varios proxies la cabecera es una lista: vale el primero.
        const first = (name: string) => request.headers.get(name)?.split(',')[0].trim();
        const protocol = first('x-forwarded-proto') ?? url.protocol.replace(':', '');
        const host = first('x-forwarded-host') ?? first('host') ?? url.host;
        return { [new URL(serverApi()).origin]: `${protocol}://${host}` };
      },
    },
  ];
}

/**
 * Todo lo común de una tienda pública: HTTP, la tienda según el dominio (antes
 * de pintar nada) y la configuración. Cada app lo añade en su app.config.ts.
 */
export function provideStorefront(config: StorefrontConfig): (Provider | EnvironmentProviders)[] {
  return [
    { provide: STOREFRONT_CONFIG, useValue: config },
    provideHttpClient(withFetch(), withInterceptors([apiUrl])),
    provideAppInitializer(() => inject(StoreContext).load()),
    // Título, descripción y canónica de cada página (buscadores y enlaces compartidos).
    provideEnvironmentInitializer(() => inject(Seo).watch()),
    { provide: TitleStrategy, useClass: SeoTitleStrategy },
  ];
}
