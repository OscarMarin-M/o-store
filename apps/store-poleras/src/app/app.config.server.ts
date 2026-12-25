import { ApplicationConfig, mergeApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { STOREFRONT_CONFIG, provideStorefrontServer } from '@o-stores/storefront-core';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    ...provideStorefrontServer(),
    // En el servidor, las peticiones a /api van directas a la API.
    {
      provide: STOREFRONT_CONFIG,
      useValue: {
        fallbackHost: 'poleras.localhost',
        serverApiUrl: (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env['API_URL'] ?? 'http://localhost:3000',
      },
    },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
