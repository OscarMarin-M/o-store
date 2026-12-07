import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import {
  provideClientHydration,
  withEventReplay,
  withHttpTransferCacheOptions,
} from '@angular/platform-browser';
import {
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withViewTransitions,
  type ActivatedRouteSnapshot,
} from '@angular/router';
import { provideStorefront } from '@o-stores/storefront-core';
import { appRoutes } from './app.routes';
import { FALLBACK_HOST } from './fallback-host';

function deepest(route: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  while (route.firstChild) route = route.firstChild;
  return route;
}

export const appConfig: ApplicationConfig = {
  providers: [
    // Lo que el servidor ya pidió a la API viaja en la página: el navegador no lo repite.
    provideClientHydration(withEventReplay(), withHttpTransferCacheOptions({ includePostRequests: false })),
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      appRoutes,
      withComponentInputBinding(),
      // La foto viaja de la tarjeta a la ficha (view-transition-name en ambas).
      // Filtrar u ordenar (misma página, otros parámetros) no hace transición.
      withViewTransitions({
        onViewTransitionCreated: ({ transition, from, to }) => {
          const a = deepest(from);
          const b = deepest(to);
          if (a.routeConfig === b.routeConfig && JSON.stringify(a.params) === JSON.stringify(b.params)) {
            transition.skipTransition();
          }
        },
      }),
      // anchorScrolling: un enlace con fragmento (#como-comprar) baja hasta esa sección.
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    // En desarrollo, http://localhost:4300 muestra la tienda poleras (su subdominio).
    ...provideStorefront({ fallbackHost: FALLBACK_HOST }),
  ],
};
