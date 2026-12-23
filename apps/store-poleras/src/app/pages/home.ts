import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, effect, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogApi, Seo, SfPhoto, StoreContext, formatBs } from '@o-stores/storefront-core';
import { SpIcon } from '../ui/icon';
import { SpProductCard } from '../ui/product-card';
import { SpValueBand } from '../ui/value-band';

const DEFAULT_TAGLINE = 'Lo que te gusta, en pequeño.';
/** Prendas en la vitrina de la portada y cuánto se queda cada una (ms). */
const SLIDES = 5;
const SLIDE_MS = 5500;
const TICK_MS = 100;
/** Lo mismo que dice la portada bajo el lema. */
const LEAD = 'Poleras y sudaderas con un emblema pequeño, del lado del corazón. Lo que te gusta, dicho en voz baja.';

@Component({
  selector: 'sp-home',
  imports: [RouterLink, SfPhoto, SpProductCard, SpValueBand, SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class HomePage {
  private readonly catalog = inject(CatalogApi);
  private readonly context = inject(StoreContext);
  private readonly seo = inject(Seo);
  protected readonly money = formatBs;
  protected readonly lead = LEAD;

  protected readonly tagline = computed(() => this.context.store()?.tagline || DEFAULT_TAGLINE);

  protected readonly news = resource({ loader: () => this.catalog.products({ sort: 'new', limit: 8 }) });

  /** Colecciones (categorías con productos), cada una con la foto de cerca de su primer emblema. */
  protected readonly collections = resource({
    loader: async () => {
      const list = (await this.catalog.categories()).filter((c) => !c.parentId && c.productCount > 0).slice(0, 4);
      return Promise.all(
        list.map(async (c) => {
          const first = (await this.catalog.products({ category: c.slug, limit: 1 })).items[0];
          return { ...c, image: first?.hoverUrl ?? first?.coverUrl ?? null };
        }),
      );
    },
  });

  /** Nombres para la cinta: las colecciones, repetidas para que no se note el corte. */
  protected readonly ribbon = computed(() => {
    const names = (this.collections.value() ?? []).map((c) => c.name);
    const base = names.length ? names : ['Anime', 'Música', 'Series', 'Memes'];
    return [...base, ...base, ...base, ...base];
  });

  /** Vitrina de la portada: hasta 5 novedades con foto y disponibles, que se turnan. */
  protected readonly slides = computed(() => (this.news.value()?.items ?? []).filter((p) => p.coverUrl && p.available).slice(0, SLIDES));
  protected readonly current = signal(0);
  protected readonly paused = signal(false);
  protected readonly slide = computed(() => this.slides()[this.current()] ?? this.slides()[0] ?? null);
  /** La primera de la vitrina: imagen al compartir la tienda. */
  protected readonly featured = computed(() => this.slides()[0] ?? null);

  /** Al final de la portada: la colección Anime (si la tienda la tiene), con sus novedades. */
  protected readonly anime = resource({
    loader: async () => {
      const category = (await this.catalog.categories()).find((c) => c.slug === 'anime' || c.name.toLowerCase() === 'anime');
      if (!category || !category.productCount) return null;
      const { items } = await this.catalog.products({ category: category.slug, sort: 'new', limit: 8 });
      return { name: category.name, slug: category.slug, items };
    },
  });

  /** ¿La prenda ya está en «Lo nuevo»? (dos fotos no pueden compartir nombre de transición). */
  protected inLatest(id: string): boolean {
    return (this.news.value()?.items ?? []).some((p) => p.id === id);
  }

  /** Tiempo (ms) que lleva la prenda actual sin pausa; al llegar a SLIDE_MS pasa a la siguiente. */
  private elapsed = 0;

  protected go(index: number): void {
    this.current.set(index);
    this.elapsed = 0;
  }

  constructor() {
    // La vitrina avanza sola solo en el navegador, si nadie la está mirando de cerca y sin
    // «reducir movimiento» (entonces se cambia con las miniaturas).
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const timer = setInterval(() => {
        const total = this.slides().length;
        if (total < 2 || this.paused() || document.hidden) return;
        this.elapsed += TICK_MS;
        if (this.elapsed >= SLIDE_MS) this.go((this.current() + 1) % total);
      }, TICK_MS);
      destroyRef.onDestroy(() => clearInterval(timer));
    });

    // Al compartir la tienda sale la novedad destacada; Google recibe nombre, redes y buscador.
    effect(() => {
      const store = this.context.store();
      if (!store) return;
      const url = this.seo.absolute('/');
      const social = [
        store.instagram && `https://www.instagram.com/${store.instagram}`,
        store.tiktok && `https://www.tiktok.com/@${store.tiktok}`,
      ].filter((x): x is string => !!x);
      this.seo.set({
        description: `${this.tagline()} ${LEAD}`,
        image: this.featured()?.coverUrl ?? null,
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'OnlineStore',
            name: store.name,
            url,
            ...(store.logoUrl ? { logo: store.logoUrl } : {}),
            ...(social.length ? { sameAs: social } : {}),
          },
          {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: store.name,
            url,
            potentialAction: {
              '@type': 'SearchAction',
              target: `${this.seo.absolute('/productos')}?buscar={search_term_string}`,
              'query-input': 'required name=search_term_string',
            },
          },
        ],
      });
    });
  }
}
