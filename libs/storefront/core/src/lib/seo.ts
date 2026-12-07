import { DOCUMENT, isPlatformServer } from '@angular/common';
import { Injectable, PLATFORM_ID, REQUEST, RESPONSE_INIT, inject } from '@angular/core';
import { Meta, Title, type MetaDefinition } from '@angular/platform-browser';
import { ResolveEnd, Router, TitleStrategy, type ActivatedRouteSnapshot } from '@angular/router';
import { StoreContext } from './store-context';
import { hostPort, storeOrigin } from './store-urls';

export interface SeoPage {
  /** Título sin el nombre de la tienda (se añade solo). Sin título: el de la tienda (inicio). */
  title?: string;
  description?: string | null;
  /** Foto para compartir (WhatsApp, Facebook…): mejor una foto de producto que el logo. */
  image?: string | null;
  type?: 'website' | 'product';
  /** Precio en BOB, para las etiquetas de producto. */
  price?: number | null;
  /** Datos estructurados de schema.org (Google muestra precio y disponibilidad). */
  jsonLd?: object | object[] | null;
  /** Página que no debe salir en buscadores (pago, pedidos, búsquedas). */
  noindex?: boolean;
}

/** Datos de ruta: `{ noindex: true }` para que la página no salga en buscadores. */
export const NOINDEX = { noindex: true } as const;

const JSON_LD_ID = 'sf-json-ld';

/**
 * Lo que leen buscadores y redes de cada página: título, descripción, foto,
 * dirección canónica (siempre en el dominio principal y sin filtros) y datos
 * estructurados. Al cambiar de página vuelve a los datos de la tienda; cada
 * página completa los suyos con `set()` cuando tiene sus datos.
 */
@Injectable({ providedIn: 'root' })
export class Seo {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);
  private readonly context = inject(StoreContext);
  private readonly request = inject(REQUEST, { optional: true });
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly router = inject(Router);
  /** Ruta de la página actual, sin filtros; null antes de la primera navegación. */
  private path: string | null = null;

  /** Lo arranca provideStorefront. Cambiar solo los filtros (?orden=) no es otra página. */
  watch(): void {
    this.router.events.subscribe((event) => {
      if (!(event instanceof ResolveEnd)) return;
      const path = event.urlAfterRedirects.split(/[?#]/)[0] || '/';
      if (path === this.path) return;
      this.path = path;
      const route = deepest(event.state.root);
      this.set({ title: route.title, noindex: route.data['noindex'] === true });
    });
  }

  set(page: SeoPage): void {
    const store = this.context.store();
    if (!store) return;
    const url = this.origin() + (this.path ?? '/');
    const description = clip(page.description || store.tagline || `Tienda online de ${store.name}.`);
    const image = page.image ? new URL(page.image, url).href : null;
    const price = page.type === 'product' ? (page.price ?? null) : null;

    this.title.setTitle(page.title ? `${page.title} | ${store.name}` : store.tagline ? `${store.name} · ${store.tagline}` : store.name);
    this.tag({ name: 'description', content: description });
    this.tag({ name: 'robots', content: page.noindex ? 'noindex' : null });
    this.tag({ property: 'og:site_name', content: store.name });
    this.tag({ property: 'og:locale', content: 'es_BO' });
    this.tag({ property: 'og:type', content: page.type ?? 'website' });
    this.tag({ property: 'og:title', content: page.title ?? store.name });
    this.tag({ property: 'og:description', content: description });
    this.tag({ property: 'og:url', content: url });
    this.tag({ property: 'og:image', content: image });
    this.tag({ property: 'product:price:amount', content: price === null ? null : price.toFixed(2) });
    this.tag({ property: 'product:price:currency', content: price === null ? null : 'BOB' });
    this.tag({ name: 'twitter:card', content: image ? 'summary_large_image' : 'summary' });
    this.canonical(page.noindex ? null : url);
    this.jsonLd(page.jsonLd ?? null);
  }

  /** Lo que se busca no existe: el servidor responde 404 y no se indexa. */
  notFound(): void {
    if (this.response) this.response.status = 404;
    this.set({ title: 'Página no encontrada', noindex: true });
  }

  /**
   * La página vive en otra dirección (un producto renombrado). En el servidor
   * responde 302 con Location (302 y no 301: si vuelve a cambiar de nombre, un
   * 301 guardado en el navegador podría dar vueltas); en el navegador cambia la
   * dirección sin dejar la vieja en el historial.
   */
  redirect(path: string): void {
    if (this.response) {
      this.response.status = 302;
      const headers = new Headers(this.response.headers);
      headers.set('Location', this.absolute(path));
      this.response.headers = headers;
    } else if (!this.server) {
      void this.router.navigateByUrl(path, { replaceUrl: true });
    }
  }

  /** Dirección completa de una ruta de la tienda, en su dominio principal. */
  absolute(path: string): string {
    return this.origin() + path;
  }

  private origin(): string {
    const domain = this.context.store()?.primaryDomain ?? '';
    if (!this.server) return storeOrigin(domain, this.document.location.protocol, this.document.location.port || null);
    const headers = this.request?.headers;
    const protocol = headers?.get('x-forwarded-proto') ?? (this.request ? new URL(this.request.url).protocol : null);
    return storeOrigin(domain, protocol, hostPort(headers?.get('x-forwarded-host') ?? headers?.get('host')));
  }

  private tag(def: { name?: string; property?: string; content: string | null }): void {
    const selector = def.name ? `name="${def.name}"` : `property="${def.property}"`;
    if (def.content === null) this.meta.removeTag(selector);
    else this.meta.updateTag(def as MetaDefinition, selector);
  }

  private canonical(url: string | null): void {
    let link = this.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!url) return link?.remove();
    if (!link) {
      link = this.document.createElement('link');
      link.rel = 'canonical';
      this.document.head.appendChild(link);
    }
    link.href = url;
  }

  private jsonLd(data: object | object[] | null): void {
    this.document.getElementById(JSON_LD_ID)?.remove();
    if (!data) return;
    const script = this.document.createElement('script');
    script.id = JSON_LD_ID;
    script.type = 'application/ld+json';
    // "<" escapado: un nombre con </script> no puede cerrar la etiqueta.
    script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
    this.document.head.appendChild(script);
  }
}

/**
 * El router pondría el `title` de la ruta a secas («Pagar») al terminar de
 * navegar, encima del que ya puso Seo («Pagar | Tienda»): aquí no hace nada.
 */
@Injectable()
export class SeoTitleStrategy extends TitleStrategy {
  override updateTitle(): void {
    // Seo pone el título en ResolveEnd.
  }
}

function deepest(route: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  while (route.firstChild) route = route.firstChild;
  return route;
}

/** Descripción en una línea y de ~160 caracteres (lo que muestran los buscadores). */
function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= 160 ? flat : `${flat.slice(0, 157).replace(/\s+\S*$/, '')}…`;
}
