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
} from '@angular/router';
import { provideStorefront } from '@o-stores/storefront-core';
import { appRoutes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    // Lo que el servidor ya pidió a la API viaja en la página: el navegador no lo repite.
    provideClientHydration(withEventReplay(), withHttpTransferCacheOptions({ includePostRequests: false })),
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      appRoutes,
      withComponentInputBinding(),
      // La foto viaja de la tarjeta a la ficha (view-transition-name en ambas).
      withViewTransitions(),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }),
    ),
    // En desarrollo, http://localhost:4300 muestra la tienda poleras (su subdominio).
    ...provideStorefront({ fallbackHost: 'poleras.localhost' }),
  ],
};
