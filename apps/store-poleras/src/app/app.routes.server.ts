import { RenderMode, ServerRoute } from '@angular/ssr';

/** Todo se pinta en el servidor en cada visita: catálogo, precios y stock cambian. */
export const serverRoutes: ServerRoute[] = [{ path: '**', renderMode: RenderMode.Server }];
